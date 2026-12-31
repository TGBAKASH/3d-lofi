# SDK and contract matrix

Research on 28 December 2026 UTC. Versions read from npm latest. The Sui and dApp Kit versions match this checkout. See [source register](RESEARCH_REGISTER.md) for inspection paths, [protocol comparison](PROTOCOL_COMPARISON.md) for operations and [limits](INTEGRATION_LIMITATIONS.md) for compatibility.

| Published package | Version | Declared Sui peer | Documented or observed network scope |
| --- | --- | --- | --- |
| [@mysten/sui](https://www.npmjs.com/package/@mysten/sui/v/3.2.0) | 3.2.0 | — | Mainnet, Testnet, Devnet, local |
| [@mysten/dapp-kit-react](https://www.npmjs.com/package/@mysten/dapp-kit-react/v/3.0.6) | 3.0.6 | — | configured networks |
| [@cetusprotocol/common-sdk](https://www.npmjs.com/package/@cetusprotocol/common-sdk/v/1.5.0) | 1.5.0 | >=2.28.0 | Mainnet, Testnet |
| [@cetusprotocol/sui-clmm-sdk](https://www.npmjs.com/package/@cetusprotocol/sui-clmm-sdk/v/1.5.0) | 1.5.0 | >=2.28.0 | Mainnet, Testnet |
| [@cetusprotocol/vaults-sdk](https://www.npmjs.com/package/@cetusprotocol/vaults-sdk/v/1.8.1) | 1.8.1 | >=2.28.0 | Mainnet, Testnet config requires verification |
| [@mysten/deepbook-v3](https://www.npmjs.com/package/@mysten/deepbook-v3/v/3.5.0) | 3.5.0 | ^3.2.0 | Mainnet, Testnet |
| [turbos-clmm-sdk](https://www.npmjs.com/package/turbos-clmm-sdk/v/4.0.2) | 4.0.2 | ^2.20.0 | Mainnet, Testnet registry |
| [@suilend/sdk](https://www.npmjs.com/package/@suilend/sdk/v/19.0.1) | 19.0.1 | >=2.31.3 <3 | Mainnet only |
| [aftermath-ts-sdk](https://www.npmjs.com/package/aftermath-ts-sdk/v/6.7.0) | 6.7.0 | >=2.0.0 <3.0.0 | Mainnet API inspected |

## Observed deployment lineage

Queried packageVersions(last 2) on the specified network. Lookup input can be an origin or an SDK published ID. The latest column records the highest observed version, without conferring signing authority. The date links to the package transaction.

| Chain | Protocol | Lookup input | Latest observed | Version | Checkpoint | Published UTC |
| --- | --- | --- | --- | --- | --- | --- |
| Mainnet | Cetus CLMM | `0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb` | `0x276cc3060ce52f746c711627dcc72fb859d75f0f31f6a0ed4cfe0ff32c7fdacd` | 16 | 360900697 | [2026-11-27](https://suiscan.xyz/mainnet/tx/rcb6qN9evdcWiJ1KjfTLbeYkmDLfPwewS13zJ462E3K) |
| Mainnet | Cetus vaults | `0xd3453d9be7e35efe222f78a810bb3af1859fd1600926afced8b4936d825c9a05` | `0x4127100c0a2beb323f7c15654271623d4b942ecf5f96cb47a6662cb6b366f690` | 18 | 360900697 | [2026-11-27](https://suiscan.xyz/mainnet/tx/9hWN5UE8XufrrMV8cpT8qtURQJjPA8canJD6JRQFwDK1) |
| Mainnet | DeepBook core | `0xbca0cefe720330e7bb4f2283438b68de6a0e656688db4ac90d61e71fe6151fe8` | `0xbca0cefe720330e7bb4f2283438b68de6a0e656688db4ac90d61e71fe6151fe8` | 9 | 360900697 | [2026-10-28](https://suiscan.xyz/mainnet/tx/3y8CSAfchzFEZXQXWEzXBoKeLAf2rmkBL2f8ydKzTLG7) |
| Mainnet | DeepBook Margin | `0x97d9473771b01f77b0940c589484184b49f6444627ec121314fae6a6d36fb86b` | `0x40fa183b5602cd0f6c4d7b16c08766ad8d7d581608fbe3b2570fe72ab4f5625f` | 8 | 360900697 | [2026-10-29](https://suiscan.xyz/mainnet/tx/76ye7Fui5AiDjUzDwuoLzXWQfeH5ZPUQKhsvufjT4CSN) |
| Mainnet | Aftermath AMM | `0xe52057ba34734150ec14b6be4c7710a2ddf46dae5a962333617cf5cba8f8b9cf` | `0xe52057ba34734150ec14b6be4c7710a2ddf46dae5a962333617cf5cba8f8b9cf` | 6 | 360900697 | [2026-11-30](https://suiscan.xyz/mainnet/tx/4k1FkU4MoHDf7wWDvS46ZFMLLpErgBJAuA3kPUpZ5Jiw) |
| Mainnet | Suilend | `0xf95b06141ed4a174f239417323bde3f209b972f5930d8521ea38a52aff3a6ddf` | `0x7ca142c84da788380c3d96f6fa4684ed597c53e2a47f3715635e3999d11dfb82` | 27 | 360900697 | [2026-12-16](https://suiscan.xyz/mainnet/tx/CRVfWhn2DYpTU4nS8NsU6da3hpjHj2t3ryPQaBmX7CvG) |
| Mainnet | Turbos | `0x91bfbc386a41afcfd9b2533058d7e915a1d3829089cc268ff4333d54d6339ca1` | `0xa5a0c25c79e428eba04fb98b3fb2a34db45ab26d4c8faf0d7e39d66a63891e64` | 22 | 360900977 | [2025-09-08](https://suiscan.xyz/mainnet/tx/4iZ5nMJbgU6VtoDXg8TsuAEg6K6y4zovDgcMqxNn4diS) |
| Mainnet | Cetus Integrate | `0x996c4d9480708fb8b92aa7acf819fb0497b5ec8e65ba06601cae2fb6db3312c3` | `0x664e941873ab88f2564ee7a4b1367d4bea554d0a6a6a7328142c02b5fc82fc78` | 18 | 360900977 | [2026-11-27](https://suiscan.xyz/mainnet/tx/913ksWJSucFuLczr6kErr8URXX5Exe5bE2sSGq3o3Pc5) |
| Testnet | Cetus CLMM | `0x5372d555ac734e272659136c2a0cd3227f9b92de67c80dc11250307268af2db8` | `0x6bbdf09f9fa0baa1524080a5b8991042e95061c4e1206217279aec51ba08edf7` | 2 | 423085727 | [2025-10-28](https://suiscan.xyz/testnet/tx/HCRDBB52QfpcMBiHUaAaAzbh9QLkVbJQ9fYjHB6e7beW) |
| Testnet | Cetus vaults | `0x325b7d67276ff809df6b3fa17a2a6fbff6aaa20e467c3cf74d1a1d09b8890bbd` | `0x6acd0c502ab22898e99bfae48444eecaffa5197003cc197a96a7627c33c318ec` | 3 | 423085727 | [2024-11-21](https://suiscan.xyz/testnet/tx/7XppvFznbCghU7anTbp4M8YytYyN3t5PHg2bkZ2xGG37) |
| Testnet | DeepBook core | `0x4b1c2a827983d8fa73f6dc366cfab23636ae52e81e499d8724b71408fe6a00a4` | `0x4b1c2a827983d8fa73f6dc366cfab23636ae52e81e499d8724b71408fe6a00a4` | 21 | 423085727 | [2026-10-29](https://suiscan.xyz/testnet/tx/FQAeQ5kYtDf5QbgGpKX5ZVTp9eZUQDbx8PgpZ5mqHLGf) |
| Testnet | DeepBook Margin | `0xb8620c24c9ea1a4a41e79613d2b3d1d93648d1bb6f6b789a7c8f261c94110e4b` | `0x0ad965f35189c7eca57d4718c8f5bf1b7f9f7eb4ced6d5b7aa6496a16d71e8d2` | 17 | 423085727 | [2026-10-29](https://suiscan.xyz/testnet/tx/8XZho1pj6MFiBme81AKnfXAiWoreadksveDQoEaezbEt) |
| Testnet | Cetus Integrate | `0xab2d58dd28ff0dc19b18ab2c634397b785a38c342a8f5065ade5f53f9dbffa1c` | `0xab2d58dd28ff0dc19b18ab2c634397b785a38c342a8f5065ade5f53f9dbffa1c` | 2 | 423086026 | [2025-10-28](https://suiscan.xyz/testnet/tx/6TgFMTWUrnGXf9EPj47xAbCFeo9kZeLxKXKnd4c5zmgv) |

## Key objects

- Mainnet Cetus global config `0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f`
- Testnet Cetus global config `0xc6273f844b4bc258952c4e477697aa12c918c8e08106fac6b934811298c9820a`
- Mainnet vault table `0x9036bcc5aa7fd2cceec1659a6a1082871f45bc400c743f50063363457d1738bd`
- Mainnet MarginRegistry `0x0e40998b359a9ccbab22a98ed21bd4346abf19158bc7980c8291908086b3a742`
- Mainnet Suilend lending market `0x84030d26d85eaa7035084a057f2f11f701b7e2e4eda87551becbc7c97505ece1`
- Mainnet Aftermath router utils from the address API `0xdc15721baa82ba64822d585a7349a1508f76d94ae80e899b06e48369c257750e`
