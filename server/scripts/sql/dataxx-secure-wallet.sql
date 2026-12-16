BEGIN;

CREATE SCHEMA IF NOT EXISTS secure;
REVOKE ALL ON SCHEMA secure FROM PUBLIC;

CREATE TABLE IF NOT EXISTS secure.wallet_address_ciphertexts (
    id UUID PRIMARY KEY,
    wallet_binding_id UUID NOT NULL UNIQUE,
    namespace TEXT NOT NULL,
    chain_id TEXT NOT NULL,
    address_ciphertext BYTEA NOT NULL,
    key_generation VARCHAR(64) NOT NULL,
    cipher_format VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON TABLE secure.wallet_address_ciphertexts FROM PUBLIC;
GRANT USAGE ON SCHEMA secure TO dataxx_poc_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE secure.wallet_address_ciphertexts TO dataxx_poc_app;

COMMIT;
