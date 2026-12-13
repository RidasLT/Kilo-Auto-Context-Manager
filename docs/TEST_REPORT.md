# v0.2.0 test report

Windows, Node v24.14.0 and npm 11.2.0. Measurements below are from Node's local test runner. The supported Node range starts at 20; versions 20 and 22 were not exercised in this run.

| Command or comparison | Result | Test runner duration |
| --- | --- | ---: |
| `npm test` on RC2 | 72 passed | 130.58 ms |
| `npm run check` | Plugin, fixtures and all three suites passed syntax checks | — |
| `git diff --check` | Passed | — |
| Preserved RC1 with its original suites | 42 passed | 117.49 ms |
| RC2 suite with the preserved RC1 implementation | 4 passed, 26 failed | 109.85 ms |
| RC2 suite with the RC2 implementation | 30 passed | 109.83 ms |

The suite preserves eight baseline checks and 34 RC1 scenarios, with 30 further regressions. It tests the real plugin module through mock host hooks. `test/kilo-fixtures.mjs` builds source-shaped data and labels synthetic cases. `KACM_PLUGIN` can point to a file URL for another implementation, including for the source-level check.

The before-and-after checks assert three outputs directly. Unknown pressure leaves two terminal incidents outstanding, two events with the same text and different envelope IDs count, and a stale reply cannot overwrite the last recorded usage. Temporary mutations that reset on unknown pressure, deduplicate by error class, or ignore stale assistant order caused 4, 17 and 3 failures respectively. Additional tests cover expired identity history, deletion, ambiguous completion, bounded logging and internal IDs in logs.

The inspected Kilo source is [v7.8.40](https://github.com/Kilo-Org/kilocode/tree/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56). The automated run above used no native host.

## Native checks (separate runs, Kilo Code 7.8.40)

| Item | Result |
| --- | --- |
| Plugin loading (`plugin.loaded`, `0.2.0`) | Verified |
| Request and response association, context pressure warnings | Verified with a local model and a very low threshold |
| Automatic compaction, recovery guidance in a summary, recovery after compaction | Not verified |
| Overall native compatibility (G12) | PARTIAL |

One attempt made no response progress for 60 seconds and was stopped; the cause was not determined. No production rollback was tested.
