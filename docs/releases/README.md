# Nexora release documentation

Release documentation is grouped by version under this directory. The canonical chronological history remains [`CHANGELOG.md`](../../CHANGELOG.md); immutable publication evidence remains under [`release-evidence/`](../../release-evidence/).

## Текущая версия исходников и архив

| Версия | Заметки | Приёмка | Статус |
|---|---|---|---|
| `3.7.1` | [Communities Hardening](3.7.1/RELEASE_NOTES.md) | [Verification](3.7.1/RELEASE_VERIFICATION.md) | [Кандидат](../../release-evidence/current.json) |
| `3.7.0` | [Communities](3.7.0/RELEASE_NOTES.md) | [Verification](3.7.0/RELEASE_VERIFICATION.md) | [Предыдущий кандидат](../../release-evidence/candidate-3.7.0.json) |
| `3.6.2` | [Scalability & Core Reliability](3.6.2/RELEASE_NOTES.md) | [Verification](3.6.2/RELEASE_VERIFICATION.md) | [Предыдущий кандидат](../../release-evidence/candidate-3.6.2.json) |
| `3.6.1` | [Core Hardening](3.6.1/RELEASE_NOTES.md) | [Verification](3.6.1/RELEASE_VERIFICATION.md) | [Предыдущий кандидат](../../release-evidence/candidate-3.6.1.json) |
| `3.6.0` | [Connect Stabilization](3.6.0/STABILIZATION.md), [Release notes](3.6.0/RELEASE_NOTES.md) | [Verification](3.6.0/RELEASE_VERIFICATION.md) | [Исторический кандидат](../../release-evidence/candidate-3.6.0.json) |
| `3.5.0` | [Release notes](3.5.0/RELEASE_NOTES.md) | [Verification](3.5.0/RELEASE_VERIFICATION.md) | Неподписанная ручная публикация |
| `3.4.0` | [Release notes](3.4.0/RELEASE_NOTES.md) | [Verification](3.4.0/RELEASE_VERIFICATION.md) | Исторические исходники |
| `3.3.4` | [Release notes](3.3.4/RELEASE_NOTES.md) | [Verification](3.3.4/RELEASE_VERIFICATION.md) | Архив |
| `3.3.3` | [Release notes](3.3.3/RELEASE_NOTES.md) | [Verification](3.3.3/RELEASE_VERIFICATION.md) | Архив |

## Repository rules

1. New release-specific notes and verification documents belong in `docs/releases/<version>/`.
2. Current product documentation links to the versioned release directory instead of duplicating release content at the repository root.
3. `CHANGELOG.md` is the only chronological release timeline.
4. `release-evidence/` stores machine-readable publication evidence and checksums.
5. Historical branch documentation remains branch-local and is not rewritten to imitate current `main`.
6. Root-level `RELEASE_NOTES_<version>.md` and `RELEASE_VERIFICATION_<version>.md` files are compatibility pointers only.

## Historical material

Older root-level release documents are preserved temporarily to avoid breaking historical links. They are migrated version-by-version only when internal relative links, release workflow inputs and consistency tests are updated in the same change.

- [3.5.0 release notes](3.5.0/RELEASE_NOTES.md)
- [3.5.0 release verification](3.5.0/RELEASE_VERIFICATION.md)
- [Nexora 3.6.0 release notes](3.6.0/RELEASE_NOTES.md)
- [Nexora 3.6.0 release verification](3.6.0/RELEASE_VERIFICATION.md)
