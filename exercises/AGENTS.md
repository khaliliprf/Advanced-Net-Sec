# Exercise solution instructions

Apply the project-root `AGENTS.md` and these rules to each assignment.

## Problem and solution

- Work through the assignments individually in their existing numbered directories. Read the original statement and inspect referenced diagrams, tables, and source passages before solving. Preserve original exercise numbering and use Persian digits in Persian headings and prose.
- Prepare a self-contained submission with the problem or its faithful restatement, the given information, relevant assumptions, the method, and the result. For a paper review or report, follow the instructor's requested deliverable and cite the source evidence for conclusions.
- Explain why the method applies and show nontrivial intermediate reasoning. Check units, variables, edge cases, protocol roles and ordering, and assumptions about trust or adversary capabilities where relevant. Separate expected behavior, formal guarantees under stated assumptions, and actual observations.
- Keep detailed teaching material under `notes/` when needed. Check that corresponding submission and teaching versions agree under matching assumptions.

## Sources, artifacts, and verification

- Keep the original statements with their assignment. Assemble each LaTeX submission through a `main.tex` in the corresponding directory. Use one editable fragment in `solutions/` per separately answered problem when the assignment has multiple problems. A single report may use its own section structure.
- Preserve reviewed LaTeX and verify draft material before using it. Keep working artifacts under `build/`.
- On a new computer or in a new chat, resume from the exercise's editable `main.tex`, solution fragments, cited references, and current submission PDF. Recreate the pinned toolchain through the root setup script when needed. Keep machine-specific paths, font selections, and generated files out of the exercise sources.
- After a successful build and PDF verification, copy the resulting PDF into the corresponding exercise directory as `HW<two-digit exercise number>-<student ID>.pdf`, using ASCII digits, for example `HW01-403131033.pdf`. After each verified rebuild, replace that file with the new output. Keep a single current submission PDF in the exercise directory and preserve the original statements and reference PDFs.
- Build the affected entry point with the root script. Inspect the rendered cover, references, digit order, Latin identifiers, equations, figures, and page layout. Report the verification actually performed and any open issue that affects the submission.
