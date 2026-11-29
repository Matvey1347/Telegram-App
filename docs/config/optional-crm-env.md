# Optional advanced CRM environment settings

These settings are deliberately omitted from the starter `.env.example` because a single API deployment works with their defaults. They remain supported for CRM deployments that need Telegram runtime relaying, on-demand media access, or explicitly granted AI processing. Do not enable CRM AI processing or add grants unless the relevant workspaces/contacts have been approved.

| Variable | Default / use |
| --- | --- |
| `CRM_RUNTIME_ENABLED` | Enabled unless explicitly set to `false`. Set false on a relay/secondary API that must not own Telegram sessions. |
| `CRM_RUNTIME_PROXY_URL` | Optional trusted API origin for relaying CRM HTTP/SSE traffic. |
| `CRM_RUNTIME_OWNER_API_PORT` | Optional port profile used when multiple local API processes share one database; only the designated port may own Telegram sessions. |
| `CRM_CHAT_ACTIONS_ENABLED` | Defaults to `true` for authorized CRM Telegram actions. Set to `false` to disable them. |
| `CRM_CHAT_MEDIA_ENABLED` | Enabled by default for authorized Telegram attachment reads. Set `false` to pause new media transfers. Upload still requires chat actions. |
| `INTERNAL_AI_SALES_PROCESSING_ENABLED` | Disabled unless explicitly set to `true`; gates CRM Sales Copilot processing. |
| `INTERNAL_AI_SALES_PROCESSING_GRANTS` | Approved workspace/contact grants for Sales Copilot. Workspace grants cover all CRM conversations in that workspace. Never put API keys here. |
| `INTERNAL_LEAD_DISCOVERY_ENABLED` | Disabled unless explicitly set to `true`; gates lead discovery ingestion and analysis. |
| `INTERNAL_LEAD_DISCOVERY_RECOVERY_MODE` | Optional lead-discovery recovery policy; defaults to `normal`. |
| `INTERNAL_LEAD_DISCOVERY_GRANTS` | Approved workspace/account/channel grants for lead discovery. |
| `INTERNAL_LEAD_QUALIFICATION_ENABLED` | Disabled unless explicitly set to `true`; gates AI lead qualification. |

The shared AI Gateway still uses `INTERNAL_AI_ENABLED` and `INTERNAL_AI_OPENAI_API_KEY` from the main environment template. Provider, model and budget selection remain in Operations > AI. An administrator
configures grants on the API host using the [Sales Copilot grant format](../plans/ai-sales-copilot.md#source-processing-and-permissions).
When using a local snapshot, use the approved local workspace or contact IDs.
Restart the local API after changing its environment.

The CRM AI editor uses `SALES_REPLY_SUGGESTION` for contextual replies and
`SALES_TEXT_PROOFREADING` for corrections. Enable and budget these categories
in the workspace AI configuration. Both require the existing approved CRM AI
processing grant. Proofreading sends only the draft and automatically preserves its language. It uses the existing operation receipt for
retries and preserves link targets and custom emoji tokens.

A one-click suggestion without a matching approval returns
`COPILOT_PROCESSING_BASIS_REQUIRED` before collecting prompt messages or
reserving usage. The editor shows the configuration error and lets the manager
generate again after approval is configured. Transport failures with uncertain
outcomes still use the original operation ID when checking the result.

The gateway caps unresolved Sales CRM operations separately from other AI
operations. Live-concurrency limits and the workspace budget still apply
across both groups. Operations → AI lists outstanding reservations. Reconcile
them using verified provider evidence.
