-- Per-account call counts for the MCP rate limits that have to hold across Cloudflare locations.
-- A rate limit binding counts each location separately, so an account calling from ten of them gets
-- ten times its budget; one row here is one count, wherever the call landed. Written by
-- countCommentsRead in sync-worker (only `read_page_comments` today).
--
-- One row per account and budget, reset in place when its window lapses, so nothing prunes it.
--
-- UNLOGGED: every counted call rewrites its row, and a count is worth nothing after a restart. No
-- WAL also keeps the churn away from Zero's replication slot.
-- NOT added to the zero_data publication: server-only table.
CREATE UNLOGGED TABLE public.mcp_call_count (
	"userId"      VARCHAR NOT NULL,
	budget        VARCHAR NOT NULL,
	"windowStart" TIMESTAMPTZ NOT NULL,
	count         INT NOT NULL,
	PRIMARY KEY ("userId", budget)
);
