# Course notes instructions

Apply the project-root `AGENTS.md` and these rules to the course notes.

## Audience and organization

- Teach prerequisites before relying on them. Refresh networking, protocol layering, probability, or cryptography where the topic requires it. Introduce new notation and show intermediate steps that carry the reasoning.
- Use `notes/complete.tex` as the entry point when comprehensive notes are created. Organize editable material in topic or chapter subdirectories and use `notes/common/settings.tex` for shared report typesetting.
- Resume notes from their editable sources and cited references. Use the root Portable toolchain and shared fonts on each computer, with build artifacts under `build/`.
- Give the complete notes one opening study guide with the scope, prerequisites, a verified source map, and reading and revision paths. Open each chapter with its central questions and how the sections build on each other. Keep topic reviews beside their topics and use the final review to synthesize the whole course.
- Build intuition with simple examples, protocol diagrams, or message sequences where useful. Define participants, trust boundaries, assumptions, and the property under discussion when they affect the explanation. Make distinctions between a source's analysis and teaching examples explicit.
- Refer to topics by name and use semantic links across chapters. Check transitions, tables, captions, and summaries in the assembled notes.

## Numbering and review

- Use chapter.section.equation numbering with a reset at each numbered section. Start a numbered section before its numbered equations. Number governing relations and results cited elsewhere. Leave one-off arithmetic unnumbered unless a later reference requires it.
- Use semantic labels and `\eqref` for internal equation references. Preserve the original identifiers of external equations, figures, or protocol steps and attribute them to their source.
- Build the affected notes and, once present, `notes/complete.tex` until cross-references stabilize. Check the cover, study guide, chapter openings, section transitions, and final review. Match the table of contents and bookmarks to their destinations, and inspect page breaks and the direction of hierarchical numbers in headings, equation tags, and references.
