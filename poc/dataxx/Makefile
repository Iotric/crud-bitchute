CC ?= clang
CFLAGS ?= -std=c11 -Wall -Wextra -Wpedantic -O2
KXX_FPFLAGS ?= -ffp-contract=fast -mfma
KEYXX_CORE_DIR ?= ../../reference-dataxx/keyxx.core.c
KEYXX_CORE_TEST_BUNDLE ?=

TARGET := build/cipher_string_wallet_poc
LIB := $(KEYXX_CORE_DIR)/build/libkeyxx_core.a

.PHONY: all test clean

all: $(TARGET)

$(LIB):
	$(MAKE) -C $(KEYXX_CORE_DIR) build/libkeyxx_core.a CC=$(CC)

$(TARGET): cipher_string_wallet_poc.c $(LIB)
	mkdir -p build
	$(CC) -I$(KEYXX_CORE_DIR)/include $(CFLAGS) $(KXX_FPFLAGS) \
		cipher_string_wallet_poc.c $(LIB) -lm -pthread -o $@

test: $(TARGET)
	@test -n "$(KEYXX_CORE_TEST_BUNDLE)" || \
		(echo 'KEYXX_CORE_TEST_BUNDLE is required' >&2; exit 2)
	$(TARGET) "$(KEYXX_CORE_TEST_BUNDLE)/keys" \
		"$(KEYXX_CORE_TEST_BUNDLE)/opt-dict/dictb.kxxopt"

clean:
	rm -rf build
