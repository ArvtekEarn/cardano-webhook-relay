Machine sources for the payload cross-check (`test/blockfrost-fixtures.test.js`), fetched 10 Dec 2026:

| File | Source | Licence |
|---|---|---|
| transaction.json, delegation.json, epoch.json | real webhook bodies in [blockfrost-go](https://github.com/blockfrost/blockfrost-go) `webhook_test.go` @ 7c2f324 (Feb 2024, mainnet + preprod) | Apache-2.0 |
| block.json, signatures.json | [blockfrost-js](https://github.com/blockfrost/blockfrost-js) `test/fixtures/utils/helpers.ts` @ cb8c6b6 (real signed block event, Apr 2022, and the SDK's 11 verify cases) | Apache-2.0 |
| openapi-schemas.json | [blockfrost/openapi](https://github.com/blockfrost/openapi) `openapi.json` @ 1d4d5d8 (= npm 0.1.93), schemas block_content, tx_content, tx_content_utxo, epoch_content, pool, tx_content_delegations; only type/nullable/required/properties/items kept | MIT |
