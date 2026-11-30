# Advanced Network Security project instructions

## Scope and layout

- This project contains the Advanced Network Security course materials, assignments, reports, and study notes. Prepare academic deliverables in LaTeX with Persian prose and established English technical terms.
- Treat `assets/` as the primary directory for course references. It groups main references, network security architecture, general network security methods, and applied cryptography. Consult the original statement in the relevant `exercises/` directory and the supporting course materials before starting each assignment.
- Keep course resources and original exercise statements intact. Preserve existing exercise directory names and numbering. Use `notes/` for teaching material and `config/` for the bundled font and university logos.
- Keep the submission and teaching versions independently editable. Use the same source evidence and assumptions for both where applicable, and explain deliberate differences in scope or conventions.
- Keep instructions in this file in English. Record durable project preferences when explicitly requested, and keep one-off assignment decisions scoped to that assignment.

## Persian writing and typesetting

- Use XeLaTeX and the shared `tex/preamble.tex`. Load ordinary packages before `xepersian`. Use `config/B-NAZANIN.TTF` for Persian prose, TeX Gyre Termes for Latin text, and the configured Arial faces for localized digits and required punctuation. The shared settings synthesize B Nazanin bold and slant. Obtain approval before substituting the Persian font.
- Write logical-order Unicode Persian with Persian yeh and kaf, consistent half-spaces, and Persian punctuation. Follow the Academy of Persian Language and Literature's *Persian Orthography*. Avoid Arabic presentation forms and investigate missing glyphs, including the combining hamza and Arabic percent that B Nazanin lacks.
- Use `\lr{...}` for inline Latin phrases, `\code{...}` for short Latin identifiers, and the `latin` environment for separate Latin passages. Preserve the literal spelling and digits of protocol identifiers, RFC numbers, code, and bibliographic titles when required.
- Use Persian digits in Persian prose, headings, captions, dates, page numbers, counters, and references. Use `\secnum{۲.۳}` for dotted identifiers in Persian context and verify their visual order. Within math, enter numeric digits using standard TeX notation and verify the localized output.
- Use `\(...\)` and `\[...\]` for inline and unnumbered display math. Use `equation` or `align` for numbered relations, semantic labels, and `\ref` or `\eqref` for references. Define notation and abbreviations on first use. Introduce important equations in prose and explain their consequences.
- Use `siunitx` for compatible quantities and units. State the conventions for networking quantities such as bits versus bytes and decimal versus binary prefixes where they affect a result. Use numerical precision justified by the inputs.
- Write formal, direct prose with clear scope and logical paragraph structure. Give figures and tables readable labels, captions, and units where appropriate. Refer to them in the text and attribute adapted or borrowed material.

## Evidence and references

- Prioritize the instructor's explicit requirements and the original exercise statement. Consult relevant lecture material and primary technical sources such as the applicable paper, RFC, or specification. Check the actual source for its version, wording, diagrams, and numbering. Explain conflicts or assumptions that change an answer.
- Separate source claims, assumptions, deductions, approximations, and observations. Report measurements, experiments, and simulations only if performed. Never invent results, deadlines, author names, or other metadata.
- Cite borrowed or adapted material at the point of use. Identify each source by its verified title, author or organization, edition or version, year when known, and relevant section, printed page, PDF page, or slide. Distinguish printed page numbers from PDF page indices when they differ.
- Use source identities that make sense to readers outside this workspace. Avoid the Persian word “محلی” and descriptions such as “نسخه محلی” and “اسلایدهای محلی” in deliverables. State material access or extraction limits when they affect verification.

## Cover, build, and review

- Use the shared `tex/cover-page.tex` and `config/aut-logo-black.png` for the cover. Keep university and course metadata in the shared cover. Confirm missing faculty, instructor, or date information before a final submission.
- Set `\AssignmentNumber{...}` for the default assignment title or `\DocumentTitle{...}` for a custom exercise, report, or booklet title. Set `\AssignmentDate{...}` when known and call `\MakeAssignmentCover` immediately after `\begin{document}`. The cover has no printed page number. The next page starts at 1.
- Build with `powershell -NoProfile -ExecutionPolicy Bypass -File ./build.ps1 -Document "<path-to-main.tex>"`. The script runs XeLaTeX twice with automatic package installation disabled. Without `-Document` it builds `setup-check.tex`, the typesetting diagnostic. Run additional passes when references or contents still change.
- Keep compilation outputs and previews in `build/`. The script names outputs by the document basename, so two sources named `main.tex` share `build/main.pdf`. Build different assignments sequentially and distinguish transient outputs from user-designated final submission PDFs.
- Check the final log for compilation errors, undefined references, duplicate destinations, missing characters, and significant overfull boxes. Inspect the rendered PDF for cover layout, page numbering, Persian and Latin direction, digit order, equations, captions, and page breaks. Report checks that could not run and any remaining defects.
