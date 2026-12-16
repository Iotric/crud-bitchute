package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

const ciphertextPrefix = "__dataxx_ciphertext_v1__:"

type clientEnvelope struct {
	Kind         string `json:"kind"`
	KeyID        string `json:"key_id"`
	GenerationID string `json:"generation_id,omitempty"`
	Profile      string `json:"profile"`
	CodeType     int    `json:"code_type"`
	Ciphertext   string `json:"ciphertext"`
}

func encodeCiphertext(der []byte, keyID string) (string, error) {
	payload, err := json.Marshal(clientEnvelope{
		Kind:       "cipherstring",
		KeyID:      keyID,
		Profile:    "keyxx-core-canonical",
		CodeType:   0,
		Ciphertext: hex.EncodeToString(der),
	})
	if err != nil {
		return "", err
	}
	return ciphertextPrefix + base64.RawURLEncoding.EncodeToString(payload), nil
}

func main() {
	if len(os.Args) != 2 {
		panic("usage: wasm_direct_write_client WASM_CIPHER_DIR")
	}
	dsn := os.Getenv("DATAXX_POC_FRONTEND_DSN")
	if dsn == "" {
		panic("DATAXX_POC_FRONTEND_DSN is required")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		panic(err)
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		panic(err)
	}

	names := []string{"a1", "a2", "a3", "upper", "b"}
	originals := make(map[int64][]byte, len(names))
	envelopes := make(map[int64]string, len(names))
	for index, name := range names {
		id := int64(101 + index)
		der, err := os.ReadFile(filepath.Join(os.Args[1], name+".der"))
		if err != nil {
			panic(err)
		}
		if len(der) == 0 || len(der) > 1024*1024 {
			panic("invalid WASM ciphertext size")
		}
		envelope, err := encodeCiphertext(der, "keyxx-poc-modern-v1")
		if err != nil {
			panic(err)
		}
		originals[id] = der
		envelopes[id] = envelope
		var existing []byte
		err = db.QueryRowContext(ctx,
			"SELECT address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?", id,
		).Scan(&existing)
		if err == nil {
			continue
		}
		if err != sql.ErrNoRows {
			panic(fmt.Sprintf("check direct ciphertext id=%d: %v", id, err))
		}
		if _, err := db.ExecContext(ctx,
			"INSERT INTO wallet_address_ciphertexts (id, address_ciphertext) VALUES (?, ?)",
			id, envelope,
		); err != nil {
			panic(fmt.Sprintf("direct ciphertext insert id=%d: %v", id, err))
		}
	}

	for id, expected := range originals {
		var actual []byte
		if err := db.QueryRowContext(ctx,
			"SELECT address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?", id,
		).Scan(&actual); err != nil {
			panic(fmt.Sprintf("read direct ciphertext id=%d: %v", id, err))
		}
		/* DataXX code_type=0 stores the hexadecimal ciphertext representation in
		   PostgreSQL BYTEA.  Its FHE layer hex-decodes that representation before
		   parsing ASN.1; verify both the stored representation and decoded bytes. */
		decoded, err := hex.DecodeString(string(actual))
		if err != nil || !bytes.Equal(decoded, expected) || !bytes.Equal(actual, []byte(hex.EncodeToString(expected))) {
			panic(fmt.Sprintf("PostgreSQL BYTEA encoding differs from WASM ciphertext id=%d", id))
		}
	}

	rows, err := db.QueryContext(ctx,
		"SELECT id FROM wallet_address_ciphertexts WHERE address_ciphertext = ? ORDER BY id", envelopes[101],
	)
	if err != nil {
		panic(fmt.Sprintf("WASM ciphertext equality query: %v", err))
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			panic(err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		panic(err)
	}
	rows.Close()
	if fmt.Sprint(ids) != "[1 2 101 102 103]" {
		panic(fmt.Sprintf("WASM same-address equality ids=%v, want [1 2 101 102 103]", ids))
	}

	rows, err = db.QueryContext(ctx,
		"SELECT id FROM wallet_address_ciphertexts WHERE address_ciphertext = ? ORDER BY id", envelopes[105],
	)
	if err != nil {
		panic(fmt.Sprintf("different-address equality query: %v", err))
	}
	var differentIDs []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			panic(err)
		}
		differentIDs = append(differentIDs, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		panic(err)
	}
	rows.Close()
	if fmt.Sprint(differentIDs) != "[3 105]" {
		panic(fmt.Sprintf("different-address equality ids=%v, want [3 105]", differentIDs))
	}

	wrongIdentity, err := encodeCiphertext(originals[101], "wrong-key-identity")
	if err != nil {
		panic(err)
	}
	if _, err := db.ExecContext(ctx,
		"INSERT INTO wallet_address_ciphertexts (id, address_ciphertext) VALUES (?, ?)", 199, wrongIdentity,
	); err == nil {
		panic("DataXX accepted a ciphertext with the wrong key identity")
	}

	fmt.Println("DATAXX_WASM_DIRECT_WRITE_OK decoded_byte_exact=5 hex_storage_exact=5 equality_ids=[1,2,101,102,103] different_ids=[3,105] wrong_identity_rejected=yes")
}
