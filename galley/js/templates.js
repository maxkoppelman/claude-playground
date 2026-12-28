/* Galley templates: starting points for the library's "New document" gallery.
 *
 * window.GalleyTemplates is an array of { id, name, blurb, src }:
 *   id     stable identifier (safe to store)
 *   name   short display name
 *   blurb  one plain sentence on what the template is for
 *   src    Galley source text
 *
 * The templates are skeletons: the front matter that gives each its look, the
 * headings that kind of document needs, and the smallest placeholder that shows
 * a pre-built format (a résumé entry, a table's header row, a problem and its
 * solution, a reference entry). They hold no sample prose, names or figures.
 * Two entries are tutorials rather than skeletons and stay fully written:
 * "Welcome to Galley" (the guided tour) and the worked example from core.js.
 *
 * Writing notes for anyone editing these:
 * - Sources are String.raw template literals, so backslashes are literal.
 *   A literal backtick would end the literal, so code fences are spliced in
 *   with ${F} and inline code spans with ${C}. Never put a backslash directly
 *   before ${...}: "\${" escapes the substitution. Use ${BS} for `\`.
 * - Front matter must be the very first line, so guidance comments sit just
 *   after it (comments inside front matter would become values).
 * - Every template should render with zero issues: each @label is defined,
 *   each [@key] has an entry line, each [^key] has its text, and all math is
 *   valid KaTeX.
 * - Placeholders: front matter values are plain words (Report title, Your
 *   Name, Organization); placeholders in the body sit in square brackets, such
 *   as [Text], [Role] or [Organization], and print exactly as typed. Avoid
 *   [@…], [^…], [toc], [lof], [lot], and [ ] or [x] at the start of a list
 *   item: those mean a citation, a footnote, a contents list or a checkbox.
 *   [Text](…) is a link, so never follow a placeholder directly with "(".
 *   Don't start a table's first body cell with "[": LaTeX export would read
 *   it as \midrule's optional width.
 * - Every template writes style: and font: so Page setup shows them. Write
 *   money as \$96,000: a bare $ starts inline maths.
 * - date: today prints today's date; \today does the same inside the text.
 * Loaded after core.js; it reads window.Galley.SAMPLE at load time.
 */
(() => {
'use strict';

const F = '```';    // a code fence
const C = '`';      // one backtick, for inline code spans
const BS = '`\\`';  // an inline code span holding a single backslash

/* 1. Blank ─────────────────────────────────────────────────────────── */
const blank = String.raw`---
title: Untitled
author: Your Name
date: today
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
---

% A blank article. Change the title and your name above, or open Page setup to choose another style.

# Introduction

Start writing here. Type / at the start of a line to insert an equation, a table, a theorem or a plot.
`;

/* 2. Report ────────────────────────────────────────────────────────── */
// Report style: left-aligned title block (organisation line, title, subtitle, author and date), the
// abstract set as a "Summary", accent-coloured numbered headings and a running footer.
// Source Serif body with Source Sans headings.
const report = String.raw`---
title: Report title
subtitle: Subtitle
author: Your Name
affiliation: Organization
date: today
style: report
accent: navy
font: serif
paper: letter
fontsize: 11pt
tags: report
---

% Report skeleton. Replace each [Text] with your own writing.
% The ::: abstract block is set as the Summary at the top. Change the heading colour with accent: above
% (navy, oxblood, forest, slate, plum or ink), or in Page setup. Separate several authors with ;.

::: abstract
[Text]
:::

# Background

[Text]

# Findings

[Text]

# Recommendations

% Each recommendation opens with a bold sentence that states it.
1. **[Recommendation].** [Text]

# Next steps

- [ ] [Step]

\appendix

# Method

[Text]
`;

/* 3. Welcome to Galley ─────────────────────────────────────────────── */
const welcome = String.raw`---
title: Welcome to Galley
date: today
abstract: This is a short tour. Read the typeset pages on the right, look at how each part is written on the left, and change anything you like. Nothing here can break, and you can start a fresh copy of this tour from the template gallery whenever you want.
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
tags: guide
---

% Sample content: the Galley tour. Edit it, break it or delete it.
% Lines that start with a percent sign, like these, are comments. They never appear on the page.

# What Galley is {#sec:what}

Galley is a place to write documents that deserve careful typesetting: papers, lecture notes, problem sets, reports, résumés and letters. You write plain text on the left, and Galley sets it as printed pages on the right, in the manner of \LaTeX{}, updating them as you type.

What you write is ordinary Markdown with a few additions for mathematics, numbering and references, and most everyday \LaTeX{} commands work as well. Click anywhere on a typeset page and the editor jumps to the line that produced it.

# Three keys to remember {#sec:keys}

You don't need to learn any syntax before you start. Three keys open menus that write it for you:

- **Type ${C}/${C} at the start of a line** to insert a block: a heading, an equation, a theorem, a table, a plot or an image.
- **Type ${BS} and a letter or two** anywhere to look up a \LaTeX{} command or symbol, such as ${C}\alpha${C}, ${C}\frac${C} or ${C}\begin{align}${C}.
- **Type ${C}@${C}** to refer to something you have labelled, such as a section or an equation. Type ${C}[@${C} to cite a source.

In a menu, use the arrow keys and Enter, or keep typing to narrow the list.

# Writing text {#sec:text}

Separate paragraphs with a blank line. Headings start with ${C}#${C}: one for a section, two for a subsection, three for a subsubsection. Galley numbers them for you; put ${C}{-}${C} at the end of a heading to leave it unnumbered.

Inside a paragraph you can write **bold** between double asterisks, *italic* between single ones, ${C}code${C} between backticks, ==highlighted text== between double equals signs and ~~struck-out text~~ between double tildes. \textsc{Small capitals} come from the \LaTeX{} command ${C}\textsc{...}${C}.

Lines that start with ${C}-${C} make a bulleted list, ${C}1.${C} a numbered one, and ${C}- [ ]${C} a checklist. Press Tab to indent an item.

- A bullet
  - A bullet inside it
- [x] A finished task
- [ ] A task still to do

> A line that starts with ${C}>${C} becomes a quotation, set in from both margins.

# Mathematics {#sec:math}

Put mathematics between dollar signs for a formula inside a sentence, like $e^{i\pi} + 1 = 0$. Two dollar signs on lines of their own make a displayed formula:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi}
$$

To number an equation, add a label in braces after the closing dollar signs. The label is the name you use to refer to it later. This source

~~~
$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$ {#eq:sum}
~~~

gives a numbered equation:

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$ {#eq:sum}

For several lines, use a \LaTeX{} environment such as ${C}align${C}, which lines the rows up on the ${C}&${C} signs:

\begin{align}\label{eq:squares}
(a + b)^2 &= a^2 + 2ab + b^2 \\
(a - b)^2 &= a^2 - 2ab + b^2
\end{align}

If a formula has a mistake, Galley shows it in red and counts it under issues at the bottom of the window, so nothing slips through unnoticed.

# Theorems and proofs {#sec:theorems}

A block that opens and closes with three colons makes a theorem, lemma, corollary, proposition, definition, example, remark or proof. Theorems are numbered, and proofs end with a small box. This source

~~~
::: theorem Pythagoras {#thm:pythagoras}
In a right triangle with legs $a$, $b$ and hypotenuse $c$,
we have $a^2 + b^2 = c^2$.
:::

::: proof
Four copies of the triangle ...
:::
~~~

is set like this:

::: theorem Pythagoras {#thm:pythagoras}
In a right triangle with legs $a$, $b$ and hypotenuse $c$, we have $a^2 + b^2 = c^2$.
:::

::: proof
Four copies of the triangle placed inside a square of side $a + b$ leave a tilted square of side $c$ uncovered. Comparing areas, $(a + b)^2 = 4 \cdot \tfrac{1}{2}ab + c^2$, which simplifies to $a^2 + b^2 = c^2$.
:::

If you prefer \LaTeX{}, ${C}\begin{theorem}[Pythagoras]${C} works too.

::: note
A ${C}note${C} block sets text apart in a box, like this one. It is good for asides; ${C}tip${C} and ${C}warning${C} work the same way.
:::

# Tables and plots {#sec:figures}

A table is rows of cells between vertical bars. The second row sets each column's alignment with colons: on the left, on the right, or on both sides to centre. A ${C}Table:${C} line above it gives a caption and a label.

Table: The inner planets. {#tbl:planets}

| Planet  | Distance from the Sun (AU) | Moons |
|:--------|---------------------------:|------:|
| Mercury |                       0.39 |     0 |
| Venus   |                       0.72 |     0 |
| Earth   |                       1.00 |     1 |
| Mars    |                       1.52 |     2 |

A ${C}plot${C} block, fenced by three backticks, draws functions of $x$: give a domain, axis labels if you like, and one function per line. A name before ${C}(x)${C} puts the curve in the legend, and a ${C}points:${C} line adds measured data.

${F}plot {#fig:waves caption="A sine wave and a damped one."}
domain: 0, 12
xlabel: x
sine(x) = sin(x)
damped(x) = exp(-x/4)*sin(x)
${F}

Click the table or the plot on the page and the editor jumps to the lines that make it. To add a picture, drop an image file onto the editor; it is stored with the document and numbered as a figure.

# Footnotes, citations and cross-references {#sec:refs}

For a footnote, write ${C}^[${C}, the note, and ${C}]${C} straight after a word.^[Like this. Notes are numbered for you and set at the foot of the page.] For a longer note, put a key such as ${C}[^long]${C} in the text and write the note on a line of its own, starting with the same key and a colon.[^long]

[^long]: This note was written on its own line further down the source. Galley moves it to the foot of the page where it is used.

To cite a source, put its key in square brackets, as in ${C}[@knuth1984]${C}, and add the entry on a line of its own that starts with the same key and a colon. Galley numbers sources in the order you cite them and lists them under References at the end. For example, Galley's pages owe a great deal to \TeX{} [@knuth1984] and \LaTeX{} [@lamport1986]. Cite several at once with ${C}[@one; @two]${C}.

To refer to anything you have labelled, write ${C}@${C} and the label. Here ${C}@sec:math${C} gives @sec:math, ${C}@eq:sum${C} gives @eq:sum, ${C}@thm:pythagoras${C} gives @thm:pythagoras, ${C}@tbl:planets${C} gives @tbl:planets and ${C}@fig:waves${C} gives @fig:waves. The numbers update themselves as you edit.

# Four document styles {#sec:styles}

Every document has a *style*, much as a \LaTeX{} document has a class:

Article
: The classic paper, and the style of this tour: a centred title and indented paragraphs, all in black.

Report
: For reports, proposals and memos: a left-aligned title block, a Summary, coloured headings and a running footer.

Résumé
: A compact one-page layout with your contact details under your name and small-capital headings.

Letter
: A letterhead with your name and contact details, the date, and open, unindented paragraphs.

The last three also take an *accent*, the colour of their headings and rules: navy, oxblood, forest, slate, plum or ink. The library's templates show each style at its best.

# Page setup and export {#sec:export}

**Page setup**, in the bar along the bottom of the window, chooses the style and its accent colour, the typeface, paper size, columns, type size, margins, line spacing and page numbers. Your choices are written into the settings block between the two ${C}---${C} lines at the top of the source, which also holds the title, authors, date and abstract, and which you can edit by hand. **Syntax help** lists everything you can write, and **History** keeps earlier versions.

**Export**, at the top right, gives you a PDF of these pages, a Word file or a \LaTeX{} file ready for pdflatex. Galley saves your work as you type. **Documents**, at the top left, takes you to the library, which lists everything you have written and is where you start new documents, from a blank page or from a template like this one.

# Keyboard shortcuts {#sec:shortcuts}

Table: Keyboard shortcuts. On Windows and Linux, use Ctrl where this says Cmd. {#tbl:keys}

| Keys | What they do |
|:--|:--|
| ${C}/${C} | Insert a block, at the start of a line |
| ${BS} | Look up a \LaTeX{} command or symbol |
| ${C}@${C} | Refer to a label; ${C}[@${C} cites a source |
| Cmd+K | Open the list of commands |
| Cmd+F | Find and replace |
| Cmd+B, Cmd+I | Bold, italic |
| Cmd+M, Cmd+E | Inline math, inline code |
| Cmd+S | Save a version to History |
| Tab, Shift+Tab | Indent or outdent a list item; in a table, move between cells |

That is the whole tour. When you are ready, start a new document from the library, or clear this one and begin.

[@knuth1984]: D. E. Knuth. *The \TeX{}book*. Addison-Wesley, 1984.
[@lamport1986]: L. Lamport. *\LaTeX{}: A Document Preparation System*. Addison-Wesley, 1986.
`;

/* 4. Paper ─────────────────────────────────────────────────────────── */
const paper = String.raw`---
title: Paper title
subtitle: Subtitle
author: First Author^1; Second Author^2
affiliation: 1=Department, Institution; 2=Department, Institution
email: first@example.com; second@example.com
date: today
keywords: first keyword, second keyword, third keyword
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
tags: paper
---

% Paper skeleton. Replace each [Text] with your own writing. For a two-column layout, set columns: 2 above.
% Cite a source with [@key] and give it an entry line like the one at the end; the reference list is built for you.

::: abstract
[Text]
:::

# Introduction

[Text] [@key]

# Methods

[Text]

# Results

[Text]

# Discussion

[Text]

# Conclusion

[Text]

[@key]: [Author]. [Title]. *[Journal]*, [Volume], [Pages], [Year].
`;

/* 5. Problem set ───────────────────────────────────────────────────── */
// ::: problem blocks are numbered Problem 1, 2, …; ::: solution blocks are set as "Solution." with no number.
const problemSet = String.raw`---
title: Problem Set 1
author: Your Name
affiliation: Course · Term
date: Due date
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
tags: homework
---

% Problem set skeleton. Write each question in a ::: problem block and your answer in a ::: solution block after it.
% Copy the pair for each further problem; they are numbered for you.

\noindent **Collaborators:** [Names]. **Sources:** [Sources].

::: problem
[Problem]
:::

::: solution
[Solution]
:::
`;

/* 6. Lecture notes ─────────────────────────────────────────────────── */
const lectureNotes = String.raw`---
title: Lecture 1: Topic
author: Your Name
affiliation: Course · Term
date: today
style: article
font: garamond
paper: letter
fontsize: 11pt
margins: normal
tags: notes
---

% Lecture notes skeleton. [toc] below prints the contents list; tocdepth: 1 above would list sections only.
% The word after ::: definition is the term it defines. Blocks also come as ::: lemma, corollary, proposition
% and remark; add * (::: example*) to leave one unnumbered.

[toc]

# Overview

[Text]

# Main results

::: definition Term
[Definition]
:::

::: theorem
[Statement]
:::

::: proof
[Proof]
:::

::: example
[Example]
:::

# Exercises

1. [Exercise]
`;

/* 7. Lab report ────────────────────────────────────────────────────── */
// The Report style with Computer Modern: the same layout as the Report template, with a classic face.
const labReport = String.raw`---
title: Experiment title
subtitle: Experiment number · Topic
author: Your Name; Lab Partner
affiliation: Course · Section
date: today
style: report
accent: slate
font: classic
paper: letter
fontsize: 11pt
tags: lab
---

% Lab report skeleton. The ::: abstract block is set as the Summary at the top.
% Add a row to the table for each measurement; Tab moves between cells.

::: abstract
[Text]
:::

# Aim

[Text]

# Theory

[Text]

# Apparatus and method

[Text]

# Results

Table: [Caption].

| Trial | [Quantity] (unit) | [Quantity] (unit) | [Result] (unit) |
|:--|--:|--:|--:|
| 1 | [Value] | [Value] | [Value] |

# Error analysis

[Text]

# Discussion

[Text]

# Conclusion

[Text]
`;

/* 8. Résumé ────────────────────────────────────────────────────────── */
// Résumé style: name, headline (subtitle) and contact line (contact:, items separated by ;) at the top.
// Each entry is "**Role** · Organization \hfill dates \\" then an italic line; \hfill sets the dates flush right.
const resume = String.raw`---
title: Your Name
subtitle: Headline
contact: you@example.com; (555) 555-0100; City, State; example.com/you
style: resume
accent: navy
font: serif
paper: letter
fontsize: 11pt
margins: tight
tags: resume
---

% Résumé skeleton. Copy the entry under Experience for each role, most recent first.
% \hfill sets the dates flush right; \\ ends the line. Skills is a list of terms, each with ": " on the next line.

# Summary

[Text]

# Experience

**[Role]** · [Organization] \hfill [Start] -- [End] \\
*[Location]*

- [Achievement]

# Education

**[Degree]** · [School] \hfill [Year]

# Skills

[Category]
: [Skills]
`;

/* 9. Letter ────────────────────────────────────────────────────────── */
// Letter style: the title is the sender's name, set as a letterhead with the contact line;
// date: today prints today's date under the rule. \\ ends a line within a paragraph, and \vspace leaves
// room for a handwritten signature.
const letter = String.raw`---
title: Your Name
contact: Street address; City, State ZIP; you@example.com; (555) 555-0100
date: today
style: letter
accent: navy
font: serif
paper: letter
fontsize: 11pt
tags: letter
---

% Letter skeleton. Add subtitle: above for a line under your name, such as your role.

[Recipient name] \\
[Title] \\
[Organization] \\
[Street address] \\
[City, State ZIP]

**Re: [Subject]**

Dear [Name],

[Text]

Sincerely,

\vspace{3.5em}

Your Name
`;

/* 10. Memo ─────────────────────────────────────────────────────────── */
// The Report style in Source Sans, without authors or date in the settings, so the title block is just the
// organisation line, the title and a rule; the To/From block is a description list (two columns in this style).
const memo = String.raw`---
title: Memo subject
affiliation: Organization · Memorandum
style: report
accent: forest
font: sans
paper: letter
fontsize: 11pt
pagenumbers: none
tags: memo
---

% Memo skeleton. \today prints today's date; write a fixed date in its place to keep one.

To
: [Names]

From
: [Name, role]

Copy
: [Names]

Date
: \today

Subject
: [Subject]

---

[Text]

# Background {-}

[Text]

# Details {-}

Table: [Caption].

| No. | Item | Owner | Due |
|:--|:--|:--|:--|
| 1 | [Item] | [Name] | [Date] |

# Next steps {-}

- [ ] [Step]
`;

/* 11. Meeting notes ────────────────────────────────────────────────── */
const meetingNotes = String.raw`---
title: Meeting name
author: Notes by Your Name
affiliation: Organization · Team
date: today
style: report
accent: navy
font: sans
paper: letter
fontsize: 11pt
pagenumbers: none
tags: meeting
---

% Meeting notes skeleton. Headings end in {-} so they are not numbered.
% Add a row to the action items table for each task; Tab moves between cells.

Present
: [Names]

Absent
: [Names]

# Agenda {-}

1. [Item]

# Discussion {-}

[Text]

# Decisions {-}

- [Decision]

# Action items {-}

| No. | Action | Owner | Due |
|:--|:--|:--|:--|
| 1 | [Action] | [Name] | [Date] |

**Next meeting:** [Date, time and place]
`;

/* 12. Essay ────────────────────────────────────────────────────────── */
const essay = String.raw`---
title: Essay title
subtitle: Subtitle
author: Your Name
date: today
style: article
font: garamond
paper: letter
fontsize: 12pt
margins: wide
tags: essay
---

% Essay skeleton: an epigraph, unnumbered sections and a reference list.
% Delete the epigraph if you don't want one. Cite a source with [@key] and give it an entry line like the one at the end.

\begin{flushright}
*[Quotation]* \\
--- [Source]
\end{flushright}

# Introduction {-}

[Text] [@key]

# Argument {-}

[Text]

# Conclusion {-}

[Text]

[@key]: [Author]. *[Title]*. [Publisher], [Year].
`;

const G = window.Galley || {};

window.GalleyTemplates = [
  { id: 'blank', name: 'Blank', blurb: 'An empty article with a title, your name and today’s date, ready to write in.', src: blank },
  { id: 'report', name: 'Report', blurb: 'Report headings in Source Serif: summary, background, findings, recommendations, next steps and an appendix.', src: report },
  { id: 'welcome', name: 'Welcome to Galley', blurb: 'A short guided tour of writing text, math, theorems, tables, plots and references, and of the four document styles.', src: welcome },
  { id: 'paper', name: 'Paper', blurb: 'A research paper outline in Computer Modern with an abstract, keywords, numbered sections and references.', src: paper },
  { id: 'problem-set', name: 'Problem set', blurb: 'A homework header with a numbered problem and its solution, ready to copy for each question.', src: problemSet },
  { id: 'lecture-notes', name: 'Lecture notes', blurb: 'Course notes in Garamond with a contents list and definition, theorem, proof and example blocks.', src: lectureNotes },
  { id: 'lab-report', name: 'Lab report', blurb: 'Lab report headings from aim to conclusion, with a summary and a results table.', src: labReport },
  { id: 'resume', name: 'Résumé', blurb: 'A one-page résumé with a contact header, small-capital section headings and dates set flush right.', src: resume },
  { id: 'letter', name: 'Letter', blurb: 'A letter with a letterhead, today’s date, a recipient block, a closing and room for a signature.', src: letter },
  { id: 'memo', name: 'Memo', blurb: 'An internal memo in Source Sans with a To and From block, a table and next steps.', src: memo },
  { id: 'meeting-notes', name: 'Meeting notes', blurb: 'Meeting notes in Source Sans with attendees, agenda, discussion, decisions and an action items table.', src: meetingNotes },
  { id: 'essay', name: 'Essay', blurb: 'A long-form essay in Garamond at 12pt with an epigraph, unnumbered sections and references.', src: essay },
  { id: 'catenary', name: 'Example: the hanging chain', blurb: 'A finished short paper that shows every feature working.', src: G.SAMPLE || '' }
].filter(t => t.src);   // drop the worked example if core.js did not load
})();
