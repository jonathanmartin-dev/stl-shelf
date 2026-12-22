## Changesets

When a pull request changes user-visible behavior, add a changeset:

```bash
bun changeset
```

Choose the bump type:

- `patch`: bug fixes, small improvements
- `minor`: new backwards-compatible features
- `major`: breaking changes

On merge to `main`, the release workflow opens/updates a "Version Packages" PR that updates `package.json` and `CHANGELOG.md`.
