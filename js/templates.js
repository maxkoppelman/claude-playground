/* Galley templates: starting points for the library's "New document" gallery.
 *
 * window.GalleyTemplates is an array of { id, name, blurb, src }:
 *   id     stable identifier (safe to store)
 *   name   short display name
 *   blurb  one plain sentence on what the template is for
 *   src    Galley source text
 *
 * Writing notes for anyone editing these:
 * - Sources are String.raw template literals, so backslashes are literal.
 *   A literal backtick would end the literal, so code fences are spliced in
 *   with ${F} and inline code spans with ${C}. Never put a backslash directly
 *   before ${...}: "\${" escapes the substitution. Use ${BS} for `\`.
 * - Front matter must be the very first line, so the "sample content" comment
 *   sits just after it (comments inside front matter would become values).
 * - Every template should render with zero issues: each @label is defined,
 *   each [@key] has an entry line, each [^key] has its text, and all math is
 *   valid KaTeX. Inline math must not contain \{ \} \% \& \_ \# \$ because
 *   those escapes are handled before math is found; use display math instead.
 * - Every template writes style: and font: so Page setup shows them. Write
 *   money as \$96,000: a bare $ starts inline maths and swallows the rest of
 *   the line (or table row). In plot labels write \% for a percent sign.
 * - Content is fictional throughout: invented people and organisations,
 *   example.com addresses and 555-01xx telephone numbers. Figures within each
 *   template agree with one another (totals add up, text matches tables).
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

/* 2. Report (the flagship) ─────────────────────────────────────────── */
// Report style: left-aligned title block (organisation line, title, subtitle, authors and date), the
// abstract set as a "Summary", accent-coloured numbered headings, tinted table headers and a running
// footer. Source Serif body with Source Sans headings. Three full pages.
const report = String.raw`---
title: Reducing Wait Times at the Riverside Clinic Network
subtitle: Findings and recommendations from a twelve-week operational review
author: Dana Okafor; Luis Brandt
affiliation: Office of Clinical Operations, Riverside Health
date: November 16, 2026
style: report
accent: navy
font: serif
paper: letter
fontsize: 11pt
tags: report
---

% Sample content: a finished report for a fictional clinic network. Every name and figure is invented,
% but they agree with one another (the totals add up and the text matches the tables), so you can see
% how a report hangs together. Keep the structure and replace the content with your own.
% The ::: abstract block is set as the Summary. Change the heading colour with accent: above
% (navy, oxblood, forest, slate, plum or ink), or in Page setup.

::: abstract
In two years the median wait at Riverside's four clinics has grown from 18 to 31 minutes, and waiting is now the most common complaint in our patient surveys. A twelve-week review of 1,240 visits found that two stages account for most of the increase: check-in, which now averages 10 minutes, and exam rooms that stand empty for 13% of clinic hours waiting to be turned over. Four changes should bring the median wait below 20 minutes by the end of June 2027, for a one-time cost of \$146,000 and \$112,000 a year after that.
:::

# Background {#sec:background}

Riverside Health runs four primary-care clinics, at Northgate, Harbor, Elm Street and Westfield, which together see about 440 patients a day.^[Visit counts are from the scheduling system for July to September 2026, excluding weekends and public holidays.] Demand has grown modestly since 2024, but waiting has grown much faster: in the third quarter of 2026 it was mentioned in 41% of negative survey comments, up from 17% two years earlier. In August the board asked us to find out where the time goes and what it would take to bring waits back to their 2024 level.

# What we found {#sec:findings}

Waits grew at every site, and demand does not explain the increase: visits per day rose by 9% over the two years while the median wait rose by 72% (@tbl:key). The rise has been steady (@fig:trend), about 1.6 minutes a quarter; if it continues, the median will be close to 38 minutes by the third quarter of 2027. Most of the extra time is spent at two points before a patient reaches a clinician.

Table: Key figures for the network, third quarter of each year. {#tbl:key}

| Measure | 2024 | 2026 | Change |
|:--|--:|--:|--:|
| Median wait, arrival to clinician | 18 min | 31 min | +72% |
| Mean time at check-in | 4 min | 10 min | +6 min |
| Exam rooms idle during clinic hours | 7% | 13% | +6 pts |
| Visits per day, all sites | 402 | 440 | +9% |
| Clinician hours per day | 236 | 252 | +7% |
| Patient rating of the visit (out of 5) | 4.1 | 3.3 | −0.8 |

${F}plot {#fig:trend caption="Network median wait by quarter, July 2024 to September 2026, with the linear trend and the 20-minute target."}
domain: 0.5, 9.5
range: 10, 35
xlabel: quarter (1 = July to September 2024)
ylabel: median wait (min)
points Observed: (1,18) (2,19.5) (3,21) (4,22) (5,24) (6,25.5) (7,27) (8,29) (9,31)
Trend(x) = 16.375 + 1.625*x
"20-minute target"(x) = 20
${F}

## Check-in has become the longest single step {#sec:checkin}

Check-in now takes 10 minutes on average, against 4 in 2024, mostly spent re-entering details we already hold: insurance, addresses and medications. Since the new records system arrived in 2025, each check-in needs four screens instead of one.

## Rooms stand empty between visits {#sec:rooms}

Exam rooms are idle for 13% of clinic hours (14% and 15% at Northgate and Westfield), waiting to be cleaned and restocked. Medical assistants turn rooms over between other tasks, so a clinician who is ready often has no room to work in.

# Recommendations {#sec:recs}

Changes 1--3 should cut the median wait to about 19 minutes (@sec:method); change 4 keeps it there.

1. **Move check-in online.** Patients confirm their details through the portal the day before, and the front desk handles only exceptions. A trial at Harbor cut check-in from 9 minutes to 3; network-wide this should save about 5 minutes.
2. **Add a room turnover aide at Northgate and Westfield.** A dedicated aide cleans and restocks rooms, cutting idle time there below 8% and saving about 3 minutes.
3. **Use one scheduling template at all four sites.** Two sites still book every visit in 20-minute slots; mixed lengths and two same-day slots per session should save about 4 minutes.
4. **Publish the wait.** Show the live median wait in each waiting room and on the website, and report it to the board monthly against a 20-minute target.

# Cost and timeline {#sec:cost}

The changes can run in parallel and be complete within 13 weeks (@tbl:cost). The one-time cost fits within the \$210,000 still unallocated in the 2027 patient-access budget.

Table: Schedule and cost of each phase. Weeks are counted from the start of the project. {#tbl:cost}

| Phase | Owner | Weeks | One-time | Per year |
|:--|:--|:--|--:|--:|
| 1. Online check-in | Information Technology | 1--10 | \$96,000 | \$18,000 |
| 2. Room turnover aides | Clinic Operations | 2--5 | \$12,000 | \$88,000 |
| 3. Scheduling template | Medical Director | 4--9 | \$24,000 | -- |
| 4. Wait-time displays | Facilities | 11--13 | \$14,000 | \$6,000 |
| **Total** | | **1--13** | **\$146,000** | **\$112,000** |

::: warning Risks to the plan, and how we will manage them
- **Older patients may not use the portal.** 22% of patients over 70 have never signed in, so each site will keep one staffed desk and offer pre-check-in by phone.
- **Hiring may be slow.** If the aide posts are empty by week 5, agency staff will cover them for up to eight weeks, for about \$9,000.
- **A new template changes clinicians' days.** We will pilot it at Elm Street for three weeks first.
:::

# Next steps {#sec:next}

- [x] Share the findings with the four site leads (November 9)
- [ ] Board decision on funding (December 9)
- [ ] Start the online check-in build and recruit the aides (January 4, 2027)
- [ ] First monthly wait-time report to the board (February 2027)

\appendix

# Method {#sec:method}

Observers recorded 1,240 visits between July 6 and September 25, 2026, 310 at each site, spread evenly across weekdays and sessions. A visit's wait runs from arrival until the clinician enters the room; we report medians, weighted across sites by visit volume. A change used by only some patients saves, on average, the share who use it times the time it saves each. For online check-in, with an uptake of $a = 0.70$ (the Harbor trial's 74%, rounded down),

$$
\Delta w \approx a\,(c_{\text{now}} - c_{\text{online}}) = 0.70 \times (10 - 3) \approx 5 \text{ minutes},
$$ {#eq:saving}

where $c$ is the mean time at check-in. The other savings were estimated the same way.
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
title: Water Uptake in Lime-Stabilised Earth Blocks
subtitle: A one-parameter model and what it predicts
author: Mira Castellanos^1; Tomas Wren^2
affiliation: 1=Department of Civil Engineering, Northfield Institute of Technology; 2=Halden Building Research Centre
email: m.castellanos@example.com; t.wren@example.com
date: today
keywords: compressed earth blocks, capillary absorption, lime stabilisation, saturation model
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
tags: paper
---

% Sample content: a short research paper. The authors, institutions, data and references are all fictional.
% Replace them with your own and keep the structure. For a two-column layout, set columns: 2 above.

::: abstract
Compressed earth blocks are cheap and low in embodied carbon, but they lose strength when wet. We immersed 18 blocks with 0%, 5% and 10% hydrated lime and fitted a one-parameter saturation model to the mass gained over eight hours. The model fits every block closely ($R^2 \ge 0.98$). Adding 10% lime lowers the final uptake by a third and triples the half-time. The model also predicts, independently of the fit, that the time to 90% of saturation is $\log_2 10 \approx 3.32$ times the time to 50%; the measured ratios agree to within 5%.
:::

# Introduction {#sec:intro}

Compressed earth blocks, soil pressed in a mould with a little lime or cement for durability, are the most industrial form of earth construction [@varga2018]. A block that absorbs water quickly loses much of its strength and is vulnerable to frost, so the rate of uptake matters as much as the amount [@marchetti2017].

Standard tests report a single number, usually the mass gained after 24 hours of immersion, which hides the dynamics. Two- and three-parameter models describe the full uptake curve well [@okoro2020] but are hard to compare across laboratories. We ask whether a single rate constant is enough. We fit the simplest saturation model (@sec:model) to blocks with three lime contents (@sec:methods), compare the fitted parameters, and test a prediction of the model that does not depend on the fit (@sec:results).

# The model {#sec:model}

Let $y(t)$ be the water taken up by a block after immersion for time $t$, as a percentage of its dry mass. If the rate of uptake is proportional to the capacity that remains, $y'(t) = k\,(y_\infty - y(t))$ with $y(0) = 0$, then

$$
y(t) = y_\infty \left(1 - e^{-kt}\right),
$$ {#eq:model}

where $y_\infty$ is the final uptake and $k > 0$ is the rate constant. The half-time is $t_{1/2} = \ln 2 / k$.

::: proposition Fixed ratio of fractional times {#thm:ratio}
Under @eq:model, the time to reach a fraction $q \in (0, 1)$ of the final uptake is $t_q = -\ln(1 - q)/k$. In particular, the ratio $t_{0.9} / t_{0.5} = \log_2 10 \approx 3.32$ is the same for every block, whatever its rate constant.
:::

::: proof
Setting $y(t_q) = q\,y_\infty$ in @eq:model gives $e^{-kt_q} = 1 - q$, so $t_q = -\ln(1 - q)/k$. The ratio $t_{0.9} / t_{0.5} = \ln 10 / \ln 2$ does not involve $k$.
:::

# Materials and methods {#sec:methods}

We pressed 18 blocks of $290 \times 140 \times 90$ mm from one sandy loam (62% sand, 24% silt, 14% clay): six with no stabiliser and six each with 5% and 10% hydrated lime by dry mass. All were pressed at 10 MPa, cured for 28 days at 20 °C and 65% relative humidity, and dried to constant mass at 60 °C. Each block was immersed in water at 20 °C and weighed to 0.1 g at twelve times between 15 minutes and 8 hours. We fitted @eq:model to each block by minimising

$$
S(y_\infty, k) = \sum_{j=1}^{12} \Bigl( y_j - y_\infty \bigl(1 - e^{-k t_j}\bigr) \Bigr)^2
$$ {#eq:lsq}

with a Gauss--Newton iteration,^[The fitting script and the raw weighings are in the supplementary material.] and read $t_{0.5}$ and $t_{0.9}$ directly from the weighings by linear interpolation.

# Results {#sec:results}

@tbl:fits and @fig:uptake give the fits, all with $R^2$ between 0.987 and 0.998. At 10% lime the final uptake falls from 14.8% to 9.6% of dry mass and the half-time rises from 0.75 to 2.24 hours.

Table: Mean fitted parameters for each lime content (six blocks each). The last column is the measured ratio of the times to 90% and 50% of the final uptake. {#tbl:fits}

| Lime | Final uptake $y_\infty$ | Rate $k$ ($\mathrm{h}^{-1}$) | Half-time $t_{1/2}$ (h) | $R^2$ | $t_{0.9}/t_{0.5}$ |
|:--|--:|--:|--:|--:|--:|
| None | 14.8% | 0.92 | 0.75 | 0.991 | 3.41 |
| 5% | 11.2% | 0.46 | 1.51 | 0.996 | 3.29 |
| 10% | 9.6% | 0.31 | 2.24 | 0.994 | 3.18 |

${F}plot {#fig:uptake caption="Water uptake against time: fitted curves from @eq:model for each lime content, with the measured means for 10\% lime (circles)."}
domain: 0, 8
range: 0, 16
xlabel: immersion time t (h)
ylabel: uptake (\% of dry mass)
"No lime"(x) = 14.8*(1 - exp(-0.92*x))
"5\% lime"(x) = 11.2*(1 - exp(-0.46*x))
"10\% lime"(x) = 9.6*(1 - exp(-0.31*x))
points: (0.5,1.5) (1,2.4) (2,4.5) (3,5.5) (4,6.7) (6,8.0) (8,8.9)
${F}

The measured ratios in the last column of @tbl:fits lie between 3.18 and 3.41, within 5% of the value 3.32 predicted by @thm:ratio. Unstabilised blocks sit slightly above it and 10% blocks slightly below.

# Discussion {#sec:discussion}

A single rate constant describes water uptake in these blocks well, and the ratio test shows that the shape of each curve, not only its scale, matches the model. For comparing mixes, the pair $(y_\infty, t_{1/2})$ says more than a 24-hour uptake figure and is no harder to measure.

The small trend in the ratio marks the model's limits. Unstabilised blocks take up water a little faster at first than @eq:model allows, the signature of an early capillary stage that lime appears to suppress; a two-stage model [@okoro2020] would capture it at the cost of a second rate constant. Our blocks also came from one soil and one press, and other soils or longer curing may behave differently [@lindgren2022].

# Conclusion {#sec:conclusion}

A one-parameter saturation model fits the water uptake of lime-stabilised earth blocks closely, and its parameter-free prediction for the ratio of fractional times holds to within 5%. We suggest that block standards report the final uptake and the half-time in place of a single 24-hour mass gain.

% Fictional references: replace them with your own sources.
[@varga2018]: S. Varga and E. Mortensen. Stabilised earth masonry: a review of mix design and durability. *Earth Building Research Letters*, 4(1):1--22, 2018.
[@marchetti2017]: L. Marchetti. *Moisture in Masonry: Models and Measurement*. Calder & Finch, 2017.
[@okoro2020]: A. Okoro and P. Lindqvist. Two-stage capillary absorption in pressed earth blocks. *Journal of Sustainable Masonry*, 11(3):245--261, 2020.
[@lindgren2022]: H. Lindgren, R. Abara and J. Tamsin. Long-term curing of lime-stabilised soils. In *Proceedings of the Northfield Materials Symposium*, pages 88--97, 2022.
`;

/* 5. Problem set ───────────────────────────────────────────────────── */
// ::: problem blocks are numbered Problem 1, 2, …; ::: solution blocks are set as "Solution." with no number.
const problemSet = String.raw`---
title: Problem Set 4
subtitle: Elimination, eigenvalues and least squares
author: Avery Chen
affiliation: MATH 221 · Linear Algebra · Fall 2026
date: Due Friday, October 16, 2026
style: article
font: classic
paper: letter
fontsize: 11pt
margins: narrow
tags: homework
---

% Sample content: a homework write-up with four worked problems.
% Course, assignment, student and due date live in the settings above (affiliation, title, author, date).
% Write each question in a ::: problem block and your answer in a ::: solution block after it.

\noindent **Collaborators:** Jamie Ortiz (Problem 4). **Sources:** lecture notes, weeks 5 and 6.

::: problem {#prob:elim}
Use Gaussian elimination to solve the system

$$
\begin{aligned}
x + 2y - z &= 3, \\
2x + 5y + z &= 14, \\
-x + y + 4z &= 9.
\end{aligned}
$$
:::

::: solution
Subtract twice the first row from the second and add the first row to the third, then subtract three times the new second row from the third:

$$
\left(\begin{array}{rrr|r} 1 & 2 & -1 & 3 \\ 2 & 5 & 1 & 14 \\ -1 & 1 & 4 & 9 \end{array}\right)
\longrightarrow
\left(\begin{array}{rrr|r} 1 & 2 & -1 & 3 \\ 0 & 1 & 3 & 8 \\ 0 & 3 & 3 & 12 \end{array}\right)
\longrightarrow
\left(\begin{array}{rrr|r} 1 & 2 & -1 & 3 \\ 0 & 1 & 3 & 8 \\ 0 & 0 & -6 & -12 \end{array}\right).
$$

Back-substitution gives $z = 2$, then $y = 8 - 3z = 2$ and $x = 3 - 2y + z = 1$, so the unique solution is $(x, y, z) = (1, 2, 2)$. Check in the third equation: $-1 + 2 + 8 = 9$.
:::

::: problem {#prob:diag}
Diagonalise $A = \begin{pmatrix} 4 & 1 \\ 2 & 3 \end{pmatrix}$ and use the result to find a formula for $A^n$.
:::

::: solution
The characteristic polynomial is

$$
\det(A - \lambda I) = (4 - \lambda)(3 - \lambda) - 2 = \lambda^2 - 7\lambda + 10 = (\lambda - 2)(\lambda - 5),
$$

so the eigenvalues are $\lambda_1 = 2$ and $\lambda_2 = 5$. Solving $(A - \lambda I)\mathbf{v} = \mathbf{0}$ gives the eigenvectors $\mathbf{v}_1 = (1, -2)^{\mathsf{T}}$ and $\mathbf{v}_2 = (1, 1)^{\mathsf{T}}$. With these as the columns of $P$,

$$
A = PDP^{-1}, \qquad
P = \begin{pmatrix} 1 & 1 \\ -2 & 1 \end{pmatrix}, \quad
D = \begin{pmatrix} 2 & 0 \\ 0 & 5 \end{pmatrix}, \quad
P^{-1} = \frac{1}{3}\begin{pmatrix} 1 & -1 \\ 2 & 1 \end{pmatrix}.
$$

Since $A^n = PD^nP^{-1}$ and $D^n$ is diagonal,

$$
A^n = \frac{1}{3}\begin{pmatrix} 2^n + 2 \cdot 5^n & 5^n - 2^n \\ 2 \cdot 5^n - 2^{n+1} & 5^n + 2^{n+1} \end{pmatrix}.
$$ {#eq:power}

Check: for $n = 1$, @eq:power gives $\tfrac{1}{3}\begin{pmatrix} 12 & 3 \\ 6 & 9 \end{pmatrix} = A$.
:::

::: problem {#prob:proj}
Let $A$ be an $n \times n$ matrix with $A^2 = A$. Show that every eigenvalue of $A$ is $0$ or $1$, and give a $2 \times 2$ example in which both occur.
:::

::: solution
Suppose $A\mathbf{v} = \lambda\mathbf{v}$ with $\mathbf{v} \neq \mathbf{0}$. Applying $A$ again, $\lambda\mathbf{v} = A\mathbf{v} = A^2\mathbf{v} = A(\lambda\mathbf{v}) = \lambda^2\mathbf{v}$, so $(\lambda^2 - \lambda)\mathbf{v} = \mathbf{0}$. Since $\mathbf{v} \neq \mathbf{0}$, $\lambda(\lambda - 1) = 0$, and $\lambda$ is $0$ or $1$.

For an example, take the projection onto the $x$-axis, $A = \begin{pmatrix} 1 & 0 \\ 0 & 0 \end{pmatrix}$. Then $A^2 = A$, with $A\mathbf{e}_1 = \mathbf{e}_1$ and $A\mathbf{e}_2 = \mathbf{0}$, so both eigenvalues occur.
:::

::: problem {#prob:lsq}
Find the least-squares line $y = c_0 + c_1 t$ through the points $(0, 1)$, $(1, 3)$, $(2, 4)$ and $(3, 4)$, and give the sum of the squared residuals.
:::

::: solution
With $M$ the $4 \times 2$ matrix whose rows are $(1, t_i)$ and $\mathbf{y} = (1, 3, 4, 4)^{\mathsf{T}}$, the normal equations $M^{\mathsf{T}}M\mathbf{c} = M^{\mathsf{T}}\mathbf{y}$ read

\begin{align*}
4c_0 + 6c_1 &= 12, \\
6c_0 + 14c_1 &= 23.
\end{align*}

The determinant is $4 \cdot 14 - 6 \cdot 6 = 20$, so by Cramer's rule

$$
c_0 = \frac{14 \cdot 12 - 6 \cdot 23}{20} = \frac{3}{2}, \qquad
c_1 = \frac{4 \cdot 23 - 6 \cdot 12}{20} = 1.
$$

The line is $y = 1.5 + t$ (@fig:lsq). The residuals are $-0.5$, $0.5$, $0.5$ and $-0.5$, so the sum of their squares is $1$. As a check, the residuals sum to zero and are orthogonal to $(0, 1, 2, 3)$, as the normal equations require.

${F}plot {#fig:lsq caption="The four data points and the least-squares line $y = 1.5 + t$."}
domain: -0.5, 3.5
range: 0, 5.5
xlabel: t
ylabel: y
points data: (0,1) (1,3) (2,4) (3,4)
"least squares"(x) = 1.5 + x
${F}
:::
`;

/* 6. Lecture notes ─────────────────────────────────────────────────── */
const lectureNotes = String.raw`---
title: Lecture 4: Groups, Subgroups and Lagrange's Theorem
author: Dr. Ruth Calder
affiliation: MATH 341 · Abstract Algebra I · Fall 2026
date: today
style: article
font: garamond
paper: letter
fontsize: 11pt
margins: normal
tags: notes
---

% Sample content: one lecture of an algebra course, with definitions, results, proofs, examples and exercises.
% Replace it with your own notes. [toc] below prints the contents list; tocdepth: 1 above would list sections only.

\newcommand{\Z}{\mathbb{Z}}

[toc]

# Why groups? {#sec:why}

Symmetry turns up everywhere: in crystals, in equations, in the moves of a puzzle. Whenever we can undo an operation and combine two operations into a third, the same few rules hold. A *group* is the algebraic structure that records exactly those rules, and nothing more. This lecture sets out the definition, its first consequences, and a counting theorem that already says something surprising about every finite group.

# Groups {#sec:groups}

::: definition Group {#def:group}
A *group* is a set $G$ together with an operation that combines any two elements $a, b \in G$ into an element $ab \in G$, such that

1. the operation is associative: $(ab)c = a(bc)$ for all $a, b, c \in G$;
2. there is an *identity* $e \in G$ with $ea = ae = a$ for all $a \in G$;
3. every $a \in G$ has an *inverse* $a^{-1} \in G$ with $aa^{-1} = a^{-1}a = e$.

The number of elements of $G$ is its *order*, written $|G|$.
:::

::: definition Abelian group {#def:abelian}
A group is *abelian* if $ab = ba$ for all $a, b \in G$.
:::

::: example* Integers and their remainders
The integers $\Z$ form an abelian group under addition, with identity $0$ and with $-n$ as the inverse of $n$. They do not form a group under multiplication, since $2$ has no integer inverse. For each $n \ge 1$ the remainders $\{0, 1, \dots, n-1\}$ form a group $\Z/n\Z$ under addition modulo $n$. @tbl:z4 gives its addition table for $n = 4$.
:::

Table: Addition in $\Z/4\Z$. Each row and each column contains every element exactly once. {#tbl:z4}

| $+$ | $0$ | $1$ | $2$ | $3$ |
|:-:|:-:|:-:|:-:|:-:|
| $0$ | $0$ | $1$ | $2$ | $3$ |
| $1$ | $1$ | $2$ | $3$ | $0$ |
| $2$ | $2$ | $3$ | $0$ | $1$ |
| $3$ | $3$ | $0$ | $1$ | $2$ |

::: example* Symmetries of a square
The eight rotations and reflections of a square form a group $D_4$ under composition. It is not abelian: a quarter turn followed by a reflection in a diagonal is not the same as that reflection followed by the quarter turn.
:::

::: remark*
When the operation is addition, as in $\Z$ and $\Z/n\Z$, we write $a + b$, $0$ and $-a$ in place of $ab$, $e$ and $a^{-1}$.
:::

# First consequences {#sec:first}

Everything in this section follows from @def:group alone, so it holds in every group at once.

::: proposition Uniqueness of the identity and of inverses {#thm:unique}
A group has exactly one identity element, and each element has exactly one inverse.
:::

::: proof
If $e$ and $e'$ are both identities, then $e = ee' = e'$: the first equality holds because $e'$ is an identity, the second because $e$ is. If $b$ and $c$ are both inverses of $a$, then $b = be = b(ac) = (ba)c = ec = c$.
:::

\begin{lemma}[Cancellation]\label{thm:cancel}
If $ab = ac$ in a group, then $b = c$. Likewise, if $ba = ca$, then $b = c$.
\end{lemma}

::: proof
Multiply both sides of $ab = ac$ on the left by $a^{-1}$ and use associativity:

$$
b = (a^{-1}a)b = a^{-1}(ab) = a^{-1}(ac) = (a^{-1}a)c = c.
$$

The second statement follows in the same way, multiplying on the right.
:::

::: proposition Inverse of a product {#thm:socks}
For all $a, b$ in a group, $(ab)^{-1} = b^{-1}a^{-1}$.
:::

::: proof
By associativity, $(ab)(b^{-1}a^{-1}) = a(bb^{-1})a^{-1} = aa^{-1} = e$, and by @thm:unique the inverse of $ab$ is unique.
:::

The order in @thm:socks matters: to undo putting on socks and then shoes, take off the shoes first.

# Subgroups {#sec:subgroups}

::: definition Subgroup {#def:subgroup}
A *subgroup* of $G$ is a subset $H \subseteq G$ that is itself a group under the operation of $G$. We write $H \le G$.
:::

Checking all of @def:group for a subset is tedious. Associativity is inherited from $G$, and the rest can be checked in one step.

::: proposition Subgroup test {#thm:test}
A non-empty subset $H \subseteq G$ is a subgroup if and only if $ab^{-1} \in H$ for all $a, b \in H$.
:::

::: proof
A subgroup certainly has this property. Conversely, take any $a \in H$. Then $e = aa^{-1} \in H$, so $b^{-1} = eb^{-1} \in H$ for every $b \in H$, and finally $ab = a(b^{-1})^{-1} \in H$. So $H$ contains the identity and is closed under inverses and products.
:::

::: example* Subgroups of the integers
For each $n \ge 0$ the multiples of $n$ form a subgroup $n\Z \le \Z$: if $a = nr$ and $b = ns$, then $a - b = n(r - s)$ is again a multiple of $n$. In fact every subgroup of $\Z$ has this form.
:::

For any $g \in G$ the powers $\langle g \rangle = \{ g^k : k \in \Z \}$ form a subgroup, the *cyclic subgroup generated by* $g$. Its order is the *order* of $g$, the smallest $k \ge 1$ with $g^k = e$ when there is one.

# Lagrange's theorem {#sec:lagrange}

For $H \le G$ and $g \in G$, the *coset* $gH$ is the set of all products $gh$ with $h \in H$. Two cosets are either equal or disjoint, and by @thm:cancel the map $h \mapsto gh$ is a bijection from $H$ to $gH$, so each coset has exactly $|H|$ elements. A finite group therefore splits into some number $m$ of cosets of equal size:

$$
G = g_1H \cup g_2H \cup \cdots \cup g_mH, \qquad |G| = m\,|H|.
$$ {#eq:cosets}

::: theorem Lagrange {#thm:lagrange}
If $H$ is a subgroup of a finite group $G$, then the order $|H|$ divides the order $|G|$.
:::

::: proof
This is the second half of @eq:cosets.
:::

::: corollary {#thm:order}
In a finite group, the order of every element divides the order of the group. A group of prime order $p$ is cyclic, generated by any element other than $e$.
:::

::: proof
The order of $g$ is $|\langle g \rangle|$, which divides $|G|$ by @thm:lagrange. If $|G| = p$ is prime and $g \neq e$, then $|\langle g \rangle|$ divides $p$ and is greater than $1$, so it equals $p$ and $\langle g \rangle = G$.
:::

::: example*
$D_4$ has order 8, so its subgroups can only have order 1, 2, 4 or 8. The four rotations form a subgroup of order 4; there is no subgroup of order 3, and no element of order 3.
:::

# Exercises {#sec:exercises}

1. Find a group and two elements $a, b$ in it for which $(ab)^{-1} \neq a^{-1}b^{-1}$.
2. List the subgroups of $\Z/6\Z$ and check that @thm:lagrange holds for each of them.
3. Show that a group in which $g^2 = e$ for every element $g$ is abelian.
4. Show that the converse of @thm:lagrange is false: the even permutations of four objects form a group of order 12 with no subgroup of order 6. (This one is harder; start by counting the elements of order 2 and 3.)
`;

/* 7. Lab report ────────────────────────────────────────────────────── */
// The Report style with Computer Modern: the same layout as the flagship report, with a classic face.
const labReport = String.raw`---
title: Measuring Gravity with a Simple Pendulum
subtitle: Experiment 3 · Oscillations
author: Avery Chen; Jamie Ortiz
affiliation: PHYS 151 · Introductory Mechanics Laboratory · Section 04
date: October 7, 2026
style: report
accent: slate
font: classic
paper: letter
fontsize: 11pt
tags: lab
---

% Sample content: a lab report with sample measurements. Replace the data and text with your own.
% The numbers are consistent: the fitted slope, the table and the error analysis all give g = 9.78 m/s².

::: abstract
We measured the period of a simple pendulum at five lengths between 0.20 m and 1.00 m and fitted the expected linear relation between the square of the period and the length. The fit gives $g = 9.78 \pm 0.10\ \mathrm{m\,s^{-2}}$, in agreement with the standard value of $9.81\ \mathrm{m\,s^{-2}}$. The uncertainty is dominated by reaction time in starting and stopping the stopwatch.
:::

# Aim and theory {#sec:aim}

The aim was to measure the gravitational acceleration $g$ from the period of a simple pendulum at several lengths, and to estimate the uncertainty of the result. For small swings, a pendulum of length $L$ has period

$$
T = 2\pi \sqrt{\frac{L}{g}},
$$ {#eq:period}

so $T^2 = (4\pi^2/g)\,L$ is proportional to $L$, and each measurement gives an estimate $g = 4\pi^2 L / T^2$. @eq:period assumes a point mass on a massless string swinging through a small angle; a release angle of $10^\circ$ lengthens the period by only about 0.2% (and so lowers $g$ by about 0.4%).

# Apparatus and method {#sec:method}

Apparatus
: A 50 g brass bob on a light, inextensible string; a clamp stand with a rigid support; a metre rule read to $\pm 2$ mm; a stopwatch; a protractor.

Method
: We clamped the string so that the pendulum swung freely and measured $L$ from the support to the centre of the bob. For each length we pulled the bob aside by less than $10^\circ$, released it without pushing, timed ten complete swings and divided by ten to find $T$. We repeated this for five lengths from 0.20 m to 1.00 m.

Timing ten swings rather than one divides the effect of reaction time (about 0.1 s at each end) by ten.

# Results {#sec:results}

@tbl:data lists the measurements and the value of $g$ that each gives on its own. The five values agree closely, with a mean of $9.78\ \mathrm{m\,s^{-2}}$ and a standard deviation of $0.05\ \mathrm{m\,s^{-2}}$.

Table: Measured periods and the value of g from each length. {#tbl:data}

| Length $L$ (m) | 10 swings (s) | Period $T$ (s) | $T^2$ ($\mathrm{s}^2$) | $g$ ($\mathrm{m\,s^{-2}}$) |
|--:|--:|--:|--:|--:|
| 0.20 | 9.0 | 0.900 | 0.810 | 9.75 |
| 0.40 | 12.7 | 1.270 | 1.613 | 9.79 |
| 0.60 | 15.5 | 1.550 | 2.403 | 9.86 |
| 0.80 | 18.0 | 1.800 | 3.240 | 9.75 |
| 1.00 | 20.1 | 2.010 | 4.040 | 9.77 |

A least-squares line through the origin, $T^2 = sL$, fitted to all five points gives a slope $s = 4.037\ \mathrm{s^2\,m^{-1}}$, and so $g = 4\pi^2 / s = 9.78\ \mathrm{m\,s^{-2}}$. @fig:fit shows the measurements, the fitted line and the line expected for $g = 9.81\ \mathrm{m\,s^{-2}}$; over this range the two are barely distinguishable.

${F}plot {#fig:fit caption="Square of the period against length: the measurements, the least-squares line (solid) and the line expected for $g = 9.81\ \mathrm{m\,s^{-2}}$ (dashed)."}
domain: 0, 1.1
range: 0, 4.5
xlabel: length L (m)
ylabel: T² (s²)
points measured: (0.2,0.810) (0.4,1.613) (0.6,2.403) (0.8,3.240) (1.0,4.040)
fit(x) = 4.037*x
expected(x) = 4*pi^2*x/9.81
${F}

# Error analysis {#sec:errors}

Since $g = 4\pi^2 L / T^2$, independent relative uncertainties in $L$ and $T$ combine in quadrature:

$$
\frac{\delta g}{g} = \sqrt{\left(\frac{\delta L}{L}\right)^2 + \left(2\,\frac{\delta T}{T}\right)^2}.
$$ {#eq:error}

For the longest pendulum, $\delta L = 0.002$ m and $\delta T = 0.01$ s (a reaction time of 0.1 s spread over ten swings), so @eq:error gives $\delta g / g \approx 0.010$ and

$$
g = 9.78 \pm 0.10\ \mathrm{m\,s^{-2}}.
$$

The timing term is five times the length term, so timing more swings would improve the result most. The scatter of the five values in @tbl:data is half the estimated uncertainty, which suggests the reaction-time estimate is, if anything, cautious.

# Discussion {#sec:discussion}

The five values of $g$ in @tbl:data show no trend with length, so neither the small-angle approximation nor the size of the bob matters at this precision. The finite size of the bob matters most for the shortest pendulum: at $L = 0.20$ m the bob's 2 cm diameter is a tenth of the length, but treating it as a solid sphere lengthens the period by only about 0.05%, far below our resolution.

The largest value, $9.86\ \mathrm{m\,s^{-2}}$ at 0.60 m, lies $0.08\ \mathrm{m\,s^{-2}}$ above the mean, less than one estimated uncertainty. It corresponds to a timing slip of about 0.06 s over ten swings, well within the reaction time of the person holding the stopwatch.

::: note Systematic effects
A release angle of $10^\circ$, air resistance and stretching of the string all lengthen the period slightly, which would make $g$ come out low. Together they account for at most 0.5% of $g$, well inside the uncertainty above.
:::

# Conclusion {#sec:conclusion}

The measured value $g = 9.78 \pm 0.10\ \mathrm{m\,s^{-2}}$ agrees with the standard value of $9.81\ \mathrm{m\,s^{-2}}$ within its uncertainty, and the square of the period was proportional to the length across the whole range, as @eq:period predicts. A photogate timer in place of the stopwatch would cut the uncertainty by a factor of about five.
`;

/* 8. Résumé ────────────────────────────────────────────────────────── */
// Résumé style: name, headline (subtitle) and contact line (contact:, items separated by ;) at the top.
// Each entry is "**Role** · Company \hfill dates \\" then an italic line; \hfill sets the dates flush right.
const resume = String.raw`---
title: Elena Sorensen
subtitle: Senior Product Manager · Payments and Platform Products
contact: elena.sorensen@example.com; (555) 555-0148; Portland, OR; example.com/elena-sorensen
style: resume
accent: navy
font: serif
paper: letter
fontsize: 11pt
margins: tight
tags: resume
---

% Sample content: every name, employer, school, date and number below is fictional.
% The page holds about this much at 11pt; at 10pt (fontsize: 10pt) there is room for another role or project.

# Summary

Product manager with eight years in payments and developer platforms, and three before that in pricing and operations consulting. Turns ambiguous problems into clear plans, works closely with engineering and design, and measures what matters.

# Experience

**Senior Product Manager** · Northwind Payments \hfill 2021 -- present \\
*Portland, OR · Payments platform for 40,000 small businesses*

- Relaunched invoicing, growing monthly payment volume from \$310M to \$540M in 18 months.
- Cut failed card payments by 23% with automatic retries and card-updater checks, recovering an estimated \$6.8M in revenue each year.
- Shipped instant payouts in five months with a team of nine; now used by 31% of merchants.
- Introduced quarterly outcome reviews, now used by all six product teams in payments.

**Product Manager** · Bluefin Software \hfill 2018 -- 2021 \\
*Seattle, WA · Developer tools for online stores*

- Owned the public API and developer portal; grew active integrations from 1,200 to 4,700.
- Cut median time to first API call from three days to 40 minutes with a new onboarding flow.
- Launched usage-based pricing for the API, adding \$2.1M in annual revenue in its first year.

**Business Analyst** · Calder & Finch Consulting \hfill 2015 -- 2018 \\
*Chicago, IL · Operations and technology consulting*

- Modelled pricing and demand for retail and logistics clients across 14 engagements.
- Built a demand forecast that cut a regional grocer's stock-outs by 18% in its first season.
- Promoted to senior analyst in 2017; trained and mentored 11 new analysts.

# Selected projects

- **Payments glossary.** A plain-language guide to 180 payments terms, used to onboard new hires.
- **Open-source retry rules.** Published the retry logic behind our 23% drop in failed payments.

# Education

**M.B.A.** · Lakeshore School of Management \hfill 2015 \\
**B.S., Economics and Computer Science** · Westbrook College \hfill 2013

# Skills

Product
: Roadmaps, discovery research, pricing, experiment design, OKRs

Technical
: SQL, Python for analysis, REST APIs, Looker, Amplitude, Figma

Payments
: Card networks, ACH and real-time payments, PCI DSS, fraud controls

Languages
: English (native), Danish (fluent), Spanish (conversational)
`;

/* 9. Letter ────────────────────────────────────────────────────────── */
// Letter style: the title is the sender's name, set as a letterhead with the subtitle and contact line;
// date: today prints today's date under the rule. \\ ends a line within a paragraph, and \vspace leaves
// room for a handwritten signature.
const letter = String.raw`---
title: Elena Sorensen
subtitle: Senior Product Manager
contact: 2148 NE Alder Street; Portland, OR 97212; elena.sorensen@example.com; (555) 555-0148
date: today
style: letter
accent: navy
font: serif
paper: letter
fontsize: 11pt
tags: letter
---

% Sample content: a cover letter. Every name and address below is fictional.

Marcus Webb \\
Vice President of Product \\
Lumen Freight \\
600 Harbor Way, Suite 400 \\
Oakland, CA 94607

**Re: Director of Product, Payments (reference PM-2214)**

Dear Mr. Webb,

I am writing to apply for the role of Director of Product, Payments at Lumen Freight. For the past eight years I have built payments and platform products, most recently at Northwind Payments, where I lead the team behind invoicing and instant payouts for 40,000 small businesses. Lumen's plan to bring same-day settlement to independent carriers is exactly the kind of problem I want to work on next.

At Northwind I led the relaunch of invoicing, which grew monthly payment volume from \$310 million to \$540 million in eighteen months. Just as important was how we got there: we interviewed more than eighty customers before writing any code, shipped in small increments, and agreed three measures of success with finance and engineering at the outset. I would bring the same discipline to Lumen's carrier payments.

I also know what it takes to grow a product team. I introduced the quarterly outcome reviews now used by all six product teams in our payments group, and I have mentored seven people into their first product roles. As Lumen grows from one product line to several, I would expect to spend as much time building the team as shipping the roadmap.

I would welcome the chance to talk about the role and how I could help. I have enclosed my résumé, and I am glad to speak at any time that suits you. Thank you for your consideration.

Sincerely,

\vspace{3.5em}

Elena Sorensen
`;

/* 10. Memo ─────────────────────────────────────────────────────────── */
// The Report style in Source Sans, without authors or date in the settings, so the title block is just the
// organisation line, the title and a rule; the To/From block is a description list (two columns in this style).
const memo = String.raw`---
title: Moving the Spring Launch to April 14
affiliation: Fieldstone Outdoor Co. · Memorandum
style: report
accent: forest
font: sans
paper: letter
fontsize: 11pt
pagenumbers: none
tags: memo
---

% Sample content: a one-page internal memo. The company, people and figures are fictional.

To
: Ridgeline launch team; regional sales leads

From
: Nadia Brooks, Director of Product Marketing

Copy
: Owen Hale, Chief Operating Officer

Date
: December 14, 2026

Subject
: New launch date for the Ridgeline spring collection

---

We are moving the launch of the Ridgeline spring collection from **Wednesday, March 17** to **Wednesday, April 14, 2027**. Every milestone before launch moves back by the same four weeks. Nothing else changes: the range, prices and marketing budget stay as approved in October.

# Why we are moving {-}

The waterproof membrane for the three Ridgeline jackets will arrive on February 8, three weeks late. Those jackets are 46% of forecast spring revenue, and keeping March 17 would leave two days instead of three weeks for rain-chamber testing. Four weeks gives us the full test period plus a week in hand.

The move costs about \$42,000 to re-book the press preview and freight, plus roughly two weeks of early-season sales in the South region. A faulty launch could cost \$310,000 or more in returns.

# What changes {-}

Table: Launch milestones before and after the change (all Wednesdays). {#tbl:milestones}

| Milestone | Was | Now | Owner |
|:--|:--|:--|:--|
| Retail sell-in meetings begin | February 3 | March 3 | Sales |
| Membrane testing complete | February 10 | March 10 | Quality |
| Press preview | March 3 | March 31 | Communications |
| Stock in stores | March 10 | April 7 | Logistics |
| Public launch | March 17 | April 14 | Marketing |

# What we need from you {-}

- [ ] **Regional sales leads:** tell key accounts by December 18, using the letter in the shared drive.
- [ ] **Communications:** rebook the press preview for March 31 by December 21.
- [ ] **Logistics:** confirm the revised freight bookings with our carrier by January 8.
- [ ] **Everyone:** update the launch dates in any plans, decks or calendars you own.

Questions to me or to Owen. Thank you.
`;

/* 11. Meeting notes ────────────────────────────────────────────────── */
const meetingNotes = String.raw`---
title: Platform Team Weekly
subtitle: Release 4.2 timeline, support backlog and first-quarter planning
author: Notes by Jordan Lee
affiliation: Larkspur Learning · Platform team
date: Tuesday, December 15, 2026
style: report
accent: navy
font: sans
paper: letter
fontsize: 11pt
pagenumbers: none
tags: meeting
---

% Sample content: names, topics and dates below are fictional.
% Headings end in {-} so they are not numbered. The discussion follows the numbered agenda; check off action items as they are done.

Present
: Alex Rivera (chair), Jordan Lee (notes), Sam Patel, Morgan Chen, Priya Raman

Guest
: Theo Marsh, Customer Support

Absent
: Casey Kim (on leave)

Agenda
: 1. Last week's actions · 2. Release 4.2 timeline · 3. Support backlog · 4. First-quarter plan

# Discussion {-}

1. **Last week's actions.** Three of the four actions are closed. The load-test report (Sam) is now due on Thursday, after the test environment was rebuilt.
2. **Release 4.2 timeline.** The vendor needs two more weeks to finish testing the new video player. Alex proposed moving the release from January 12 to January 26 rather than shortening testing, and everyone agreed. January 26 is still before the spring term at 41 of our 46 partner schools; the other five get it in the February maintenance window.
3. **Support backlog.** Theo reported 312 open tickets, up from 190 a month ago. Nearly two-thirds are password-reset requests that began with the single sign-on change on November 30. A self-service reset flow should halve new tickets within a fortnight.
4. **First-quarter plan.** Morgan shared the draft roadmap. The group agreed to keep two weeks of the quarter free for fixes from the accessibility audit, whose findings are due in late January.

# Decisions {-}

| Topic | Decision | Owner |
|:--|:--|:--|
| Release 4.2 | Move the release to January 26; keep the full testing period | Alex |
| Password resets | Ship self-service reset behind a flag this week | Priya |
| Roadmap | Hold two weeks of the first quarter for audit fixes | Morgan |

# Action items {-}

- [ ] **Alex:** confirm the January 26 date with the vendor, by Wednesday, December 16
- [ ] **Priya:** release self-service password reset to 10% of schools, by Friday, December 18
- [ ] **Sam:** circulate the load-test report, by Thursday, December 17
- [ ] **Theo:** send the weekly ticket count to this group every Monday
- [x] **Morgan:** share the draft first-quarter roadmap (done in the meeting)

**Next meeting:** Tuesday, December 22, 10:00, Room 3B. Agenda items to Jordan by Monday noon.
`;

/* 12. Essay ────────────────────────────────────────────────────────── */
const essay = String.raw`---
title: Notes on a Notebook
subtitle: On keeping a record of one's days
author: Nell Ashdown
date: today
style: article
font: garamond
paper: letter
fontsize: 12pt
margins: wide
tags: essay
---

% Sample content: an essay with an epigraph, unnumbered sections, footnotes and references.
% The author, the epigraph and the sources are all fictional. Replace them with your own.

\begin{flushright}
*The page keeps what the mind was too busy to notice.* \\
--- Ines Calloway, *A Year of Small Pages*
\end{flushright}

# An ordinary habit {-}

For years I carried a small notebook without quite knowing why. It held train times, half-remembered lines from songs, the names of plants, sums that never balanced. None of it seemed worth keeping, and yet I kept it.^[Eleven notebooks so far, all the same size, all bought from the same stationer, who has twice threatened to stop stocking them.] Only later did I notice that the notebook remembered things differently from the way I did: it kept the details and dropped the conclusions, where my memory did the reverse.

Writers have long described the notebook as a record less of events than of the person noticing them [@calloway2019]. That seems right to me. Reading an old page, I rarely learn what happened that day. I learn what I thought was worth writing down, which is a stranger and more useful thing to know.

# What the page remembers {-}

A notebook is patient in a way that a mind is not. It does not tidy its contents into a story, and it does not forget the parts that turned out to be unimportant.[^order] Going back through one is like meeting an earlier self who has not yet heard how things turned out.

[^order]: The entries also keep their order, which memory rarely does. Seeing what came before what is often the most surprising part.

This is not always comfortable. The notebook from the spring I changed jobs is full of lists: things to ask, things to finish, people to thank. I remember that season as a time of calm decision. The lists suggest otherwise. They are written in a hurry, crossed out and rewritten, and one page holds nothing but the same telephone number copied out three times. Memory had quietly edited the season into something more flattering, and the notebook had declined to go along with it.

It would be easy to conclude that the notebook is simply more truthful, but that is not quite it either. The notebook is partial in its own way. It records what I chose to write down, in the moment, with no idea of what would matter later. It is a witness, not a judge, and like any witness it saw only what was in front of it.

# Public and private {-}

There is a case for keeping notes in the open, where others can read and answer them, and a case for keeping them private [@okafor2022, p. 41]. Open notes improve with company: a question asked in public gathers answers, and an idea shared early is tested sooner. Private notes have a different virtue. Nobody is watching, so there is no need to be clever or consistent, and the page can hold a thought before it is ready to be defended.

I find I need both, but the private kind is the one I would miss. Most of what I write in the notebook is unfinished, and most of it stays that way. The few ideas that survive are stronger for having been allowed to be foolish first.

# A small discipline {-}

People sometimes ask what the notebook is for, and I have learned not to answer too quickly. It is not a diary: it records almost nothing about how I felt. It is not a commonplace book either, although quotations find their way in. The nearest description I have is that it is a place to practise noticing. Writing a thing down, even badly, asks me to look at it for a few seconds longer than I otherwise would, and those seconds add up.^[A friend who draws keeps a sketchbook for the same reason. She says the drawings are mostly bad and the looking is always good.]

The discipline is a modest one. The notebook has to come out of the pocket, the pen has to work, and the sentence has to be finished before the train arrives. None of it is difficult, but all of it has to be done every day, and on the days I forget, I notice the difference.

# Coda {-}

I still carry the notebook. Most of what goes into it will never be read again, and that no longer bothers me. The point was never the reading. It was the small daily act of paying attention, and the page is simply where that attention leaves a mark.

% Fictional references: replace them with real sources.
[@calloway2019]: I. Calloway. *A Year of Small Pages*. Harrow & Vale, 2019.
[@okafor2022]: T. Okafor. The open notebook. *The Quarterly Margin*, 14(2):33--48, 2022.
`;

const G = window.Galley || {};

window.GalleyTemplates = [
  { id: 'blank', name: 'Blank', blurb: 'An empty article with a title, your name and today’s date, ready to write in.', src: blank },
  { id: 'report', name: 'Report', blurb: 'A polished three-page report in Source Serif with a summary, key figures, a trend chart, a costed plan and a running footer.', src: report },
  { id: 'welcome', name: 'Welcome to Galley', blurb: 'A short guided tour of writing text, math, theorems, tables, plots and references, and of the four document styles.', src: welcome },
  { id: 'paper', name: 'Paper', blurb: 'A short research paper in Computer Modern with an abstract, keywords, a proposition, a table, a plot and references.', src: paper },
  { id: 'problem-set', name: 'Problem set', blurb: 'A homework write-up with numbered problems, worked solutions, aligned working and a fitted plot.', src: problemSet },
  { id: 'lecture-notes', name: 'Lecture notes', blurb: 'Course notes in Garamond with a contents list, definitions, theorems, proofs, examples and exercises.', src: lectureNotes },
  { id: 'lab-report', name: 'Lab report', blurb: 'A lab write-up in the Report style and Computer Modern, with a summary, data table, fitted plot and error analysis.', src: labReport },
  { id: 'resume', name: 'Résumé', blurb: 'A one-page résumé with a contact header, small-capital section headings and dates set flush right.', src: resume },
  { id: 'letter', name: 'Letter', blurb: 'A one-page cover letter with a letterhead, today’s date, a recipient block and room for a signature.', src: letter },
  { id: 'memo', name: 'Memo', blurb: 'A one-page internal memo in Source Sans with a To and From block, a milestone table and action items.', src: memo },
  { id: 'meeting-notes', name: 'Meeting notes', blurb: 'Meeting notes in Source Sans with attendees, an agenda, discussion, a decisions table and action items.', src: meetingNotes },
  { id: 'essay', name: 'Essay', blurb: 'A long-form essay in Garamond at 12pt with an epigraph, unnumbered sections, footnotes and references.', src: essay },
  { id: 'catenary', name: 'Example: the hanging chain', blurb: 'A finished short paper that shows every feature working.', src: G.SAMPLE || '' }
].filter(t => t.src);   // drop the worked example if core.js did not load
})();
