# dsh-update-notice

A standard Client-only bundle that keeps a page from silently running an old
plugin graph.

- On boot it reads the page graph revision (`ctx.modules.manifest.rev`).
- While the page is visible it re-reads the Host's current boot graph from the
  page HTML (`?__dsh_graph_probe=<ts>`, `cache: no-store`) every 30 s.
- When the two differ it shows a small notice in `conversation.composer.dock`:
  "有新版本，点此刷新".
- Optional auto reload (`config.autoReload`, default `true`) only fires when:
  the composer textarea is empty, the document is visible, no reload happened
  in the last 60 s, and the notice is not dismissed.
- Cross-release changes (`ctx.modules.entries.releaseChange`) also show the
  notice; the official settings page keeps its own banner.

The probe never reloads on its own when the Host revision is unreadable; it
fails open and keeps the page as-is.
