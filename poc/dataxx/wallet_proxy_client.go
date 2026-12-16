package main

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"os"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

func main() {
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

	const addressA = "0x0000000000000000000000000000000000000001"
	const addressB = "0x0000000000000000000000000000000000000002"
	for _, row := range []struct {
		id      int64
		address string
	}{{1, addressA}, {2, addressA}, {3, addressB}} {
		if _, err := db.ExecContext(ctx,
			"INSERT INTO wallet_address_ciphertexts (id, address_ciphertext) VALUES (?, ?)",
			row.id, row.address,
		); err != nil {
			panic(fmt.Sprintf("insert id=%d: %v", row.id, err))
		}
	}

	readCipher := func(id int64) []byte {
		var value []byte
		if err := db.QueryRowContext(ctx,
			"SELECT address_ciphertext FROM wallet_address_ciphertexts WHERE id = ?", id,
		).Scan(&value); err != nil {
			panic(fmt.Sprintf("read id=%d: %v", id, err))
		}
		if len(value) == 0 {
			panic("empty ciphertext")
		}
		return value
	}
	a1 := readCipher(1)
	a2 := readCipher(2)
	b := readCipher(3)
	if bytes.Equal(a1, a2) {
		panic("two public encryptions of one address unexpectedly have identical bytes")
	}
	fmt.Printf("CIPHERTEXT_BYTES id1=%d id2=%d id3=%d probabilistic=yes\n", len(a1), len(a2), len(b))

	idsFor := func(address string) []int64 {
		rows, err := db.QueryContext(ctx,
			"SELECT id FROM wallet_address_ciphertexts WHERE address_ciphertext = ? ORDER BY id", address,
		)
		if err != nil {
			panic(fmt.Sprintf("equality query: %v", err))
		}
		defer rows.Close()
		var ids []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				panic(err)
			}
			ids = append(ids, id)
		}
		if err := rows.Err(); err != nil {
			panic(err)
		}
		return ids
	}
	matchesA := idsFor(addressA)
	matchesMissing := idsFor("0x0000000000000000000000000000000000000003")
	if len(matchesA) != 2 || matchesA[0] != 1 || matchesA[1] != 2 {
		panic(fmt.Sprintf("same-address equality ids=%v, want [1 2]", matchesA))
	}
	if len(matchesMissing) != 0 {
		panic(fmt.Sprintf("different-address equality ids=%v, want none", matchesMissing))
	}
	fmt.Println("DATAXX_WALLET_POSTGRESQL_POC_OK equality_ids=[1,2] different_address_matches=0")
}
