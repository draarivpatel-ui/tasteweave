# TasteWeave Devpost Submission

## Elevator pitch

TasteWeave turns twenty taste sliders into explained cultural matches, a budgeted afternoon plan, and a living canvas signature. It is a transparent taste graph planner where every recommendation, score, and planning decision can be inspected locally.

## Links

- Live Demo: https://draarivpatel-ui.github.io/tasteweave/
- Repository: https://github.com/draarivpatel-ui/tasteweave

## 60-second judge demo script

| Time | Judge action | What to point out |
| --- | --- | --- |
| 0:00-0:08 | Open the live demo and press `Run 30s Judge Demo` above the fold. | The Night Market Walker session loads, the exact planner allocates the $40 budget, and a live verdict card shows cost, fit, and SHA-256 integrity proof before any scrolling. |
| 0:08-0:20 | In `The Discovery Catalog`, choose the `Food` filter, then return to `Everything`. | Every card shows fit with exact attribute gaps. The `Synthetic catalog, 40 invented entries` and `Synthetic archetypes, not real people` badges make the data boundary explicit. |
| 0:20-0:38 | In `The Afternoon Planner`, set `Budget for the session` to `$40`, raise `Focus`, choose `Exact optimum`, then press `Plan My Afternoon`. | The Agent Ledger narrates read, mood, budget, search, select, review, and done. The plan cards and the `Taste and Cost Frontier` update without a network call. |
| 0:38-0:50 | Press `O` to switch back to `Slot shares`, then press `P` to plan again. | The same state now produces the slot-share answer. Compare both markers on the frontier and the cost and fit summary. |
| 0:50-1:00 | Open `Lab`, then press `Run Self-Tests Again` or `Tamper Check`. | The lab audits the planner with a five-profile budget ladder, regret curve, SHA-256 stamped exports, share links, and deterministic in-page checks. |

## Inspiration

Recommendation products often ask for trust without showing their work. TasteWeave was inspired by a simple question: what if a cultural recommendation system behaved like an explainable planning instrument instead of a black box? The project uses invented data so the logic can be demonstrated openly without pretending to know real people or real venues.

## What it does

TasteWeave lets a user rate twenty attributes across music, film, food, books, and places. It then:

- Scores forty invented catalog entries with a visible mean-gap similarity formula.
- Compares the profile with eight invented taste-neighbor archetypes.
- Draws a live radar chart and woven thread signature on canvas.
- Plans a listen, watch, cook, and read afternoon within a budget from `$0` to `$80`.
- Offers two planning strategies: fixed slot shares and an exact multiple-choice knapsack optimum.
- Writes a step-by-step planning trace to the Agent Ledger.
- Plots all 4096 complete plans on a cost and fit frontier.
- Audits the two strategies in a regret lab with digest-stamped JSON, CSV, and Markdown briefs.
- Encodes the complete planner state in a strict `#tw=` share hash.
- Adds a one-click judge demo above the fold that loads a contrasting budget and mood session, runs the deterministic exact planner, and verifies the canonical plan digest live.

## How we built it

The app is a static HTML, CSS, and JavaScript module project with no runtime dependencies and no build step. Pure engine modules own profile math, similarity, mood weighting, itinerary planning, tracing, exact optimization, frontier enumeration, canonical serialization, and SHA-256. The interface uses semantic HTML controls and canvas rendering. The Node built-in test runner exercises the engine, markup, accessibility contracts, export hardening, codec rejection cases, and in-page self-test battery.

## Challenges

The hardest problem was making the exact planner both correct and understandable. A greedy slot-share plan is easy to narrate but can leave fit unused; the exact dynamic program is stronger but less intuitive. The frontier chart, regret lab, brute-force cross-checks, and decision trace exist to make that difference visible instead of asking judges to accept it on faith.

A second challenge was export integrity. Canonical JSON serialization, prototype-key rejection, formula-safe CSV cells, digest parity across formats, and fail-closed share links all needed deterministic hostile-input coverage.

## Accomplishments

- The exact optimizer is cross-checked against independent brute-force search across seeded profiles, moods, constraints, and budgets.
- Zero-budget sessions remain feasible because every planner slot has free catalog entries.
- The page keeps synthetic data, computed data, and local browser storage visibly labeled.
- Keyboard users can plan with `P`, switch strategy with `O`, disable those shortcuts, and operate the lab chart markers.
- The project ships as one static page with no accounts, tracking, keys, or runtime network calls.

## What we learned

Explainability is an interface problem as much as an algorithm problem. The moment each score exposed its ingredient gaps, each plan exposed its decision trace, and each optimization claim exposed a frontier, the system became easier to evaluate and easier to trust. We also learned that defensive serialization deserves the same care as core scoring when a page exports and restores user state.

## What's next

The documented data seam is ready for a live taste API: replace the synthetic catalog and neighbor arrays while preserving the engine contract. Next product steps include per-slot constraints such as maximum cook time, richer mood presets, saved comparison profiles, and a small visual regression harness for the canvas output.

## Assistance disclosure

Generative coding tools helped draft portions of the implementation, tests, and documentation. The maintainer directed the work, inspected the result, and remains responsible for the final submission.

## Local verification

```sh
npm test
```

`npm test` is the exact repository command; [package.json](package.json) maps it to `node --test`. There is no dependency install step.

## Built with

JavaScript, HTML canvas, CSS, Node.js built-in test runner.
