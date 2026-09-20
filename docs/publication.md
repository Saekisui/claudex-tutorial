# Public repository migration

The new working tree replaces the previous tutorial, PDF and social cards with a runnable engineering showcase and technical documentation. The original application remains unchanged.

Imported: a generic app-server transport module. Adapted: Claude process management, Codex lifecycle/event normalization, application-owned conversation continuity. Added: neutral UI, deterministic demo, atomic local store, regression tests, CI and a public-content scanner.

Excluded: original system instructions, personal profiles, conversations, memory databases, media, account credentials, local paths, custom MCP connections and runtime logs. All examples are synthetic.

## Git history boundary

Removing a file from the current tree does **not** remove it from previous commits. This working branch retains the original tutorial repository's history; its old title, PDF and cards remain retrievable there. Publishing this branch updates the current tree; it does not rewrite remote history.

If the hiring-facing repository must have no reference to the previous presentation, publish a new repository from a clean export of this tree, after review. A history rewrite of the existing repository is a separate operation and cannot remove third-party forks or copies.

The automated scanner checks the publishable working files for common credentials, machine paths and prohibited runtime artifacts. It is a regression check, not a comprehensive guarantee that all sensitive information is absent. It does not certify old binary assets or Git history.
