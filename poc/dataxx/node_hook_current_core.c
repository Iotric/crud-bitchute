//go:build linux && amd64 && cgo

// The constraint above must match node_linux_amd64.go, the only file that
// uses this hook. Without it the go tool sees a C file in a package that has
// no cgo import on this platform and refuses the whole package ("C source
// files not allowed when not using cgo or SWIG"), which took every importer
// of fpgacard -- proxy, mysqlserver, backend, the cmd binaries -- down with it
// on macOS and under CGO_ENABLED=0.

/* node_hook.c -- route the cipherint VALUE lane to the shared keyed card service.
 *
 * WHY A HOOK AND NOT A NEW BATCH PATH. dataxx must not open the card directly: the card is
 * single-open and a second opener HANGS, wedging both processes (modelxx needs it too). The
 * sanctioned path is the node service on :8787 (or the hub on :8790). But a naive "convert
 * ciphertext -> words, send, convert back" transport would drop the INDEX lane, which carries
 * the order-revealing token dataxx uses for non-negativity proofs and ORDER BY pushdown.
 *
 * KxxOptIntValueBatchHook is exactly the right seam. kxx_cipher_int_{add,sub,mul}_batch_hook
 * computes the index lane itself and delegates ONLY the value lane to the hook, so results are
 * structurally identical to the pure-CPU path (the header guarantees a NULL hook is
 * byte-identical to looping kxx_cipher_int_*). We supply a hook whose implementation is a TCP
 * round trip instead of a PCIe one.
 *
 * WIRE FORMAT is the node's st24.raw, INT lane: 16 words in per op (a[8] then b[8]), 8 words
 * out. Word packing is lifted verbatim from the decrypt-verified st24_client, which is the
 * only reference that has been checked against real ciphertext on silicon.
 *
 * The node serves ONE REQUEST PER CONNECTION and closes; do not try to pool the socket (the hub
 * learned that the hard way -- 186 requests produced 341 failures). */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <unistd.h>
#include <errno.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>
#include "keyxx/sdk_types.h"
#include "keyxx/asn1.h"
#include "keyxx/sdk_v8.h"

/* Integer value-lane hooks are unavailable in the current core. */

#define NH_INW 16u   /* words the caller sends per op: a[8] + b[8] */
#define NH_OW   8u   /* words returned per op                     */

/* ---- base64 ------------------------------------------------------------------ */
static const char NHB64[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static int nh_b64val(int c){
    if(c>='A'&&c<='Z') return c-'A';
    if(c>='a'&&c<='z') return c-'a'+26;
    if(c>='0'&&c<='9') return c-'0'+52;
    if(c=='+') return 62;
    if(c=='/') return 63;
    return -1;
}
static size_t nh_b64enc(const uint8_t *in,size_t n,char *out){
    size_t o=0;
    for(size_t i=0;i<n;i+=3){
        unsigned v=(unsigned)in[i]<<16;
        if(i+1<n) v|=(unsigned)in[i+1]<<8;
        if(i+2<n) v|=(unsigned)in[i+2];
        out[o++]=NHB64[(v>>18)&63]; out[o++]=NHB64[(v>>12)&63];
        out[o++]= i+1<n?NHB64[(v>>6)&63]:'=';
        out[o++]= i+2<n?NHB64[v&63]:'=';
    }
    out[o]=0; return o;
}
static size_t nh_b64dec(const char *in,size_t n,uint8_t *out,size_t omax){
    size_t o=0; int acc=0,bits=0;
    for(size_t i=0;i<n;i++){
        int v=nh_b64val((unsigned char)in[i]);
        if(v<0) continue;
        acc=(acc<<6)|v; bits+=6;
        if(bits>=8){ bits-=8; if(o>=omax) return 0; out[o++]=(uint8_t)((acc>>bits)&0xFF); }
    }
    return o;
}

/* ---- value-lane <-> card words (verbatim from st24_client) --------------------- */
static void nh_ipart_to_w(const uint64_t *x, uint64_t a, uint32_t *w){
    w[0]=(uint32_t)(((x[1]&0xFFFFu)<<16)|(x[0]&0xFFFFu));
    w[1]=(uint32_t)(((x[3]&0xFFFFu)<<16)|(x[2]&0xFFFFu));
    w[2]=(uint32_t)(a&0xFFFFFFFFu); w[3]=(uint32_t)(a>>32);
}
static void nh_icipher_to_w(const KxxOptIntCipher *c, uint32_t *w){
    for(int i=0;i<2;i++) nh_ipart_to_w(c->x.data+(size_t)i*4, c->a[i], w+4*i);
}
static void nh_w_to_icipher(const uint32_t *sp, KxxOptIntCipher *gc){
    for(int i=0;i<2;i++){
        const uint32_t *w=sp+4*i;
        gc->x.data[4*i+0]=w[0]&0xFFFFu; gc->x.data[4*i+1]=w[0]>>16;
        gc->x.data[4*i+2]=w[1]&0xFFFFu; gc->x.data[4*i+3]=w[1]>>16;
        gc->a[i]=(uint64_t)w[2]|((uint64_t)w[3]<<32);
    }
}

/* ---- transport ---------------------------------------------------------------- */
static int nh_writeall(int fd,const char *p,size_t n){
    while(n){ ssize_t w=write(fd,p,n); if(w<=0){ if(w<0&&errno==EINTR) continue; return -1; } p+=w; n-=(size_t)w; }
    return 0;
}
/* Reads until a complete line containing resultWords (or an error object) has arrived.
 * Deliberately does NOT wait for EOF: the node closes after replying but the hub does not, and
 * an EOF-terminated loop hangs forever against the hub while working against the node. */
static char *nh_read_reply(int fd,size_t hint){
    size_t cap=hint+65536, got=0;
    char *buf=(char*)malloc(cap);
    if(!buf) return NULL;
    for(;;){
        if(got+1>=cap){ size_t nc=cap*2; char *nb=(char*)realloc(buf,nc); if(!nb){ free(buf); return NULL; } buf=nb; cap=nc; }
        ssize_t n=read(fd,buf+got,cap-got-1);
        if(n<0){ if(errno==EINTR) continue; free(buf); return NULL; }
        if(n==0) break;
        got+=(size_t)n; buf[got]=0;
        char *rw=strstr(buf,"resultWords");
        if(rw&&strchr(rw,'\n')) break;
        if(strstr(buf,"\"ok\":false")&&memchr(buf,'\n',got)) break;
    }
    buf[got]=0;
    return buf;
}

/* Endpoint. Set once from Go (which owns transport selection: hub vs node vs direct), with the
 * env var kept as a fallback so the C side stays usable standalone -- node_hook_test.c drives it
 * without any Go. Written before any batch runs and not mutated afterwards. */
static char nh_addr_buf[128];
void kxx_node_hook_set_addr(const char *addr){
    if(addr==NULL||*addr==0){ nh_addr_buf[0]=0; return; }
    size_t n=strlen(addr);
    if(n>=sizeof nh_addr_buf) n=sizeof nh_addr_buf-1;
    memcpy(nh_addr_buf,addr,n);
    nh_addr_buf[n]=0;
}
static const char *nh_addr(void){
    if(nh_addr_buf[0]) return nh_addr_buf;
    const char *e=getenv("DATAXX_CARD_NODE");
    return (e&&*e)?e:"127.0.0.1:8787";
}

/* One st24.raw round trip. Returns 0 on success. */
static int nh_roundtrip(const char *stOp,const uint32_t *in,size_t words,uint32_t *out,size_t outwords){
    char host[128]; int port=8787;
    { const char *a=nh_addr(); const char *c=strrchr(a,':');
      size_t hl=c?(size_t)(c-a):strlen(a);
      if(hl>=sizeof host) hl=sizeof host-1;
      memcpy(host,a,hl); host[hl]=0;
      if(c) port=atoi(c+1); }

    size_t rawb=words*sizeof(uint32_t);
    char *b64=(char*)malloc(rawb*4/3+8);
    if(!b64) return -1;
    nh_b64enc((const uint8_t*)in,rawb,b64);

    size_t reqn=strlen(b64)+128;
    char *req=(char*)malloc(reqn);
    if(!req){ free(b64); return -1; }
    int rn=snprintf(req,reqn,"{\"op\":\"st24.raw\",\"stOp\":\"%s\",\"inputWords\":\"%s\"}\n",stOp,b64);
    free(b64);
    if(rn<=0){ free(req); return -1; }

    int fd=socket(AF_INET,SOCK_STREAM,0);
    if(fd<0){ free(req); return -1; }
    int one=1; setsockopt(fd,IPPROTO_TCP,TCP_NODELAY,&one,sizeof one);
    struct sockaddr_in sa; memset(&sa,0,sizeof sa);
    sa.sin_family=AF_INET; sa.sin_port=htons((uint16_t)port);
    if(inet_pton(AF_INET,host,&sa.sin_addr)!=1){ close(fd); free(req); return -1; }
    if(connect(fd,(struct sockaddr*)&sa,sizeof sa)){ close(fd); free(req); return -1; }
    int wr=nh_writeall(fd,req,(size_t)rn);
    free(req);
    if(wr){ close(fd); return -1; }

    char *rep=nh_read_reply(fd,outwords*sizeof(uint32_t)*4/3);
    close(fd);
    if(!rep) return -1;

    char *p=strstr(rep,"\"resultWords\":\"");
    if(!p){ free(rep); return -1; }
    p+=15;
    char *e=strchr(p,'"');
    if(!e){ free(rep); return -1; }
    size_t nb=nh_b64dec(p,(size_t)(e-p),(uint8_t*)out,outwords*sizeof(uint32_t));
    free(rep);
    return nb==outwords*sizeof(uint32_t) ? 0 : -1;
}

/* The hook body. `outs` is zero-initialised by the core; we fill the value lane only. */
/* Pairs actually forwarded to the node by ONE kxx_node_int_batch_der call, carried in hook.ctx.
 * Not the batch size: the core decides each pair's index lane on the host first and hands the hook
 * only pairs that need value-lane work -- a zero result goes to its "zero partition" as a public
 * Enc(0) (sdk_cipher_int_add_like_batch). For WHERE enc_col = literal that is every matching row. */
typedef struct { size_t forwarded; } nh_tally;

static int nh_batch(const char *stOp, void *ctx, KxxOptIntCipher *outs,
                    const KxxOptIntCipher *a, const KxxOptIntCipher *b, size_t n){
    if(n==0) return 0;
    if(outs==NULL||a==NULL||b==NULL) return -1;
    uint32_t *in =(uint32_t*)calloc(n*NH_INW,sizeof(uint32_t));
    uint32_t *out=(uint32_t*)calloc(n*NH_OW ,sizeof(uint32_t));
    if(!in||!out){ free(in); free(out); return -1; }
    for(size_t k=0;k<n;k++){
        nh_icipher_to_w(&a[k],&in[k*NH_INW+0]);
        nh_icipher_to_w(&b[k],&in[k*NH_INW+8]);
    }
    int rc=nh_roundtrip(stOp,in,n*NH_INW,out,n*NH_OW);
    /* `outs` arrives ZERO-INITIALISED, not allocated -- the header is explicit that a backend
     * needing pre-sized buffers allocates them itself. Writing into outs[k].x.data without this
     * is a NULL deref (segfault, found the hard way). Shape (2,4) matches the word layout: two
     * parts, four x-limbs each. */
    if(rc==0) for(size_t k=0;k<n;k++){
        outs[k]=kxx_opt_int_cipher_new(2,4);
        if(outs[k].x.data==NULL){ rc=-1; break; }
        nh_w_to_icipher(&out[k*NH_OW],&outs[k]);
    }
    free(in); free(out);
    if(rc==0 && ctx!=NULL) ((nh_tally*)ctx)->forwarded += n;
    return rc;
}

static int nh_add(void *ctx,KxxOptIntCipher *o,const KxxOptIntCipher *a,const KxxOptIntCipher *b,size_t n,
                  const KxxOptIntPubkey *pk,const KxxOptDict *opt,KxxOptWorkspace *ws){
    (void)pk;(void)opt;(void)ws; return nh_batch("int_add",ctx,o,a,b,n);
}
static int nh_sub(void *ctx,KxxOptIntCipher *o,const KxxOptIntCipher *a,const KxxOptIntCipher *b,size_t n,
                  const KxxOptIntPubkey *pk,const KxxOptDict *opt,KxxOptWorkspace *ws){
    (void)pk;(void)opt;(void)ws; return nh_batch("int_sub",ctx,o,a,b,n);
}
static int nh_mul(void *ctx,KxxOptIntCipher *o,const KxxOptIntCipher *a,const KxxOptIntCipher *b,size_t n,
                  const KxxOptIntPubkey *pk,const KxxOptDict *opt,KxxOptWorkspace *ws){
    (void)pk;(void)opt;(void)ws; return nh_batch("int_mul",ctx,o,a,b,n);
}

/* The current core removed KxxOptIntValueBatchHook and the three
 * kxx_cipher_int_*_batch_hook entry points.  There is no safe way to preserve
 * the node's value-only acceleration contract through the remaining API:
 * computing only the value lane here would discard the core-owned index lane.
 * Return unsupported so the existing Go caller takes its tested CPU fallback.
 * Fraction node operations below remain available and unchanged. */
int kxx_node_int_batch_der(KxxV8Session *s, int which,
                           const uint8_t *const *ad, const size_t *al,
                           const uint8_t *const *bd, const size_t *bl,
                           size_t n, KxxBytes *outs, size_t *forwarded){
    (void)s; (void)which; (void)ad; (void)al; (void)bd; (void)bl;
    (void)n; (void)outs;
    if(forwarded!=NULL) *forwarded=0;
    return -1;
}
/* Probe: one 1-op int_add round trip. Used to decide whether the node path is usable at all,
 * without opening the card. Returns 1 if the node answered with a well-formed result. */
int kxx_node_hook_probe(void){
    uint32_t in[NH_INW]; uint32_t out[NH_OW];
    memset(in,0,sizeof in); memset(out,0,sizeof out);
    return nh_roundtrip("int_add",in,NH_INW,out,NH_OW)==0 ? 1 : 0;
}

/* Equality from node-computed differences.
 *
 * EqualIntBatch is: card computes a-b, then the HOST compares each difference against a public
 * Enc(0). Only the subtraction is card work, so routing equality through the node means replacing
 * that step and keeping the zero-test exactly as it was -- SK-free, no secret key anywhere.
 *
 * `ders`/`lens` are the marshalled differences the node returned. Writes 1/0 per element into
 * out_eq. Returns 0 on success. */
int kxx_node_equal_from_diffs(KxxV8Session *s,
                              const uint8_t *const *ders, const size_t *lens,
                              size_t n, uint8_t *out_eq){
    if(s==NULL||ders==NULL||lens==NULL||out_eq==NULL) return -1;
    KxxBytes zb; memset(&zb,0,sizeof zb);
    if(kxx_v8_cipher_int64_encrypt_public(s,0,&zb)!=0) return -1;
    KxxCipherInt zero; memset(&zero,0,sizeof zero);
    int zst=kxx_asn1_unmarshal_cipher_int(zb.data,zb.len,&zero);
    kxx_bytes_free(&zb);
    if(zst!=0) return -1;

    int rc=0;
    for(size_t i=0;i<n;i++){
        KxxCipherInt d; memset(&d,0,sizeof d);
        if(kxx_asn1_unmarshal_cipher_int(ders[i],lens[i],&d)!=0){ rc=-1; break; }
        int cmp=0;
        if(kxx_cipher_int_compare(&d,&zero,&cmp)!=0){ kxx_cipher_int_free(&d); rc=-1; break; }
        out_eq[i] = (cmp==0) ? 1u : 0u;
        kxx_cipher_int_free(&d);
    }
    kxx_cipher_int_free(&zero);
    return rc;
}

/* ===================== FRAC lane over the node ==================================================
 *
 * The INT lane above hand-packs its st24 words (lifted from the decrypt-verified st24_client). The
 * FRAC lane does NOT need that: the SDK owns the cipherfloat word layout and exposes it, so this
 * packs through kxx_v8_cipher_fraction_{pack,unpack}_st24_words_* rather than re-deriving a format
 * that would silently drift from the card's.
 *
 * Geometry, matching kxx_card_api_service.c: 24 words IN per op (two operands packed together) and
 * KXX_CARD_OUT_WORDS==12 OUT, unpacked as part_count=2 words_per_part=6 into one cipherfloat.
 *
 * stOp is the BARE name -- "add"/"sub"/"mul"/"div". The int lane uses "int_add"/etc; the service
 * rejects anything else with `unknown op (keyed frac only: add,sub,mul,div)`.
 */
#define NH_FRAC_INW 24u  /* words sent per frac op: both operands, packed by the SDK */
#define NH_FRAC_OW  12u  /* == KXX_CARD_OUT_WORDS */

int kxx_node_frac_batch_bytes(KxxV8Session *s, const char *stOp,
                              const uint8_t *const *ad, const size_t *al,
                              const uint8_t *const *bd, const size_t *bl,
                              size_t n, KxxBytes *outs);

int kxx_node_frac_batch_bytes(KxxV8Session *s, const char *stOp,
                              const uint8_t *const *ad, const size_t *al,
                              const uint8_t *const *bd, const size_t *bl,
                              size_t n, KxxBytes *outs)
{
    if(s==NULL||stOp==NULL||ad==NULL||al==NULL||bd==NULL||bl==NULL||outs==NULL) return -1;
    if(n==0) return 0;
    uint32_t *in  = (uint32_t*)calloc(n*NH_FRAC_INW, sizeof(uint32_t));
    uint32_t *out = (uint32_t*)calloc(n*NH_FRAC_OW,  sizeof(uint32_t));
    if(in==NULL||out==NULL){ free(in); free(out); return -1; }

    int rc = 0;
    for(size_t k=0; k<n; k++){
        KxxBytes pr[2];
        pr[0].data=(uint8_t*)ad[k]; pr[0].len=al[k];
        pr[1].data=(uint8_t*)bd[k]; pr[1].len=bl[k];
        KxxSt24WordBuffer wb; memset(&wb,0,sizeof wb);
        if(kxx_v8_cipher_fraction_pack_st24_words_from_bytes(s,pr,2,&wb)!=0){ rc=-1; break; }
        /* Refuse a geometry we did not expect rather than sending a short frame the fabric would
         * answer with a stale or partial packet. */
        if(wb.words==NULL || wb.word_count!=NH_FRAC_INW){ kxx_v8_st24_word_buffer_free(&wb); rc=-1; break; }
        memcpy(&in[k*NH_FRAC_INW], wb.words, NH_FRAC_INW*sizeof(uint32_t));
        kxx_v8_st24_word_buffer_free(&wb);
    }

    if(rc==0) rc = nh_roundtrip(stOp, in, n*NH_FRAC_INW, out, n*NH_FRAC_OW);

    if(rc==0){
        for(size_t k=0; k<n; k++){
            KxxBytes res; memset(&res,0,sizeof res);
            if(kxx_v8_cipher_fraction_unpack_st24_words_to_bytes(s,&out[k*NH_FRAC_OW],NH_FRAC_OW,
                                                                 2,6,&res,1)!=0){ rc=-1; break; }
            outs[k]=res;   /* caller frees via kxx_bytes_free, as with the int path */
        }
    }
    free(in); free(out);
    return rc;
}
