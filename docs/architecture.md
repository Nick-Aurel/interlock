# Interlock architecture

See [architecture.svg](architecture.svg) and [architecture.png](architecture.png).

```mermaid
flowchart LR
  Crew[Crew UI] -->|utterance| Lambda[Lambda mediation]
  Lambda -->|embed plus parse| Bedrock[Bedrock Titan and Claude]
  Lambda -->|SERIALIZABLE grant txn as agent-propose| CRDB[CockroachDB]
  Auditor[Auditor MCP] -->|read-only SELECT as agent-read| CRDB
  Ccloud[ccloud CLI] -->|node kill and audit export| S3[S3 audit bucket]
  CRDB -->|EXPERIMENTAL_AUDIT| S3
```

The grant path is one SERIALIZABLE transaction: vector alias resolution (scope), exact-key claim insert (correctness), precedent recall (display), permit + audit write. If CockroachDB or embeddings are unavailable, no claim is granted.

Three service accounts, no account holds two roles:

| Account | Path |
|---|---|
| `agent-propose` | Grant/refuse INSERT on claims, permits, audit |
| `agent-execute` | Release UPDATE after human authority |
| `agent-read` | MCP + handover SELECT only |

Demo stills for the four required shots live in [shots/](shots/).
