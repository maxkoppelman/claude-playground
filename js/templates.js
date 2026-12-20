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
font: classic
paper: letter
columns: 1
fontsize: 11pt
---

% Placeholder text: replace the title, your name and this heading.

# Introduction

Start writing. Type / at the start of a line to insert an equation, theorem, table or plot.
`;

/* 2. Welcome to Galley ─────────────────────────────────────────────── */
const welcome = String.raw`---
title: Welcome to Galley
date: today
abstract: This is a short tour. Read the typeset pages on the right, look at how each part is written on the left, and change anything you like. Nothing here can break, and you can start a fresh copy of this tour from the template gallery whenever you want.
font: classic
paper: letter
columns: 1
fontsize: 11pt
tags: guide
---

% Sample content: the Galley tour. Edit it, break it or delete it.
% Lines that start with a percent sign, like these, are comments. They never appear on the page.

# What Galley is {#sec:what}

Galley is a place to write documents that deserve careful typesetting: papers, lecture notes, problem sets, letters, reports. You write plain text on the left, and Galley sets it as printed pages on the right, in the manner of \LaTeX{}, updating them as you type.

What you write is ordinary Markdown with a few additions for mathematics, numbering and references. If you already know \LaTeX{}, most of its everyday commands work as well. Click anywhere on a typeset page and the editor jumps to the line that produced it.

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
A ${C}note${C} block sets text apart in a box, like this one. It is good for asides and warnings.
:::

# Tables and plots {#sec:figures}

A table is rows of cells between vertical bars. The second row sets each column's alignment with colons: on the left, on the right, or on both sides to centre. A ${C}Table:${C} line above the table gives it a caption and a label. You don't need to line the bars up; Galley doesn't mind.

Table: The inner planets. {#tbl:planets}

| Planet  | Distance from the Sun (AU) | Moons |
|:--------|---------------------------:|------:|
| Mercury |                       0.39 |     0 |
| Venus   |                       0.72 |     0 |
| Earth   |                       1.00 |     1 |
| Mars    |                       1.52 |     2 |

A ${C}plot${C} block draws functions of $x$. It starts with a line of three backticks and the word ${C}plot${C}, with the label and caption in braces, and ends with three backticks. Inside, give a domain, axis labels if you want them, and one function per line. A name before ${C}(x)${C} puts that curve in the legend.

${F}plot {#fig:waves caption="A sine wave and a damped one."}
domain: 0, 12
xlabel: x
sine(x) = sin(x)
damped(x) = exp(-x/4)*sin(x)
${F}

Click the table or the plot on the page and the editor jumps to the lines that make it, so you can see exactly how each was written.

To add a picture, drop an image file onto the editor. It is stored with the document and numbered as a figure.

# Footnotes, citations and cross-references {#sec:refs}

For a footnote, write ${C}^[${C}, the note, and ${C}]${C} straight after a word.^[Like this. Notes are numbered for you and set at the foot of the page.] For a longer note, put a key such as ${C}[^long]${C} in the text and write the note on a line of its own, starting with the same key and a colon.[^long]

[^long]: This note was written on its own line further down the source. Galley moves it to the foot of the page where it is used.

To cite a source, put its key in square brackets, as in ${C}[@knuth1984]${C}, and add the entry on a line of its own that starts with the same key and a colon. Galley numbers sources in the order you cite them and lists them under References at the end. For example, Galley's pages owe a great deal to \TeX{} [@knuth1984] and \LaTeX{} [@lamport1986]. You can cite several sources at once, ${C}[@one; @two]${C}, or add a page, ${C}[@one, p. 12]${C}.

To refer to anything you have labelled, write ${C}@${C} and the label. Here ${C}@sec:math${C} gives @sec:math, ${C}@eq:sum${C} gives @eq:sum, ${C}@thm:pythagoras${C} gives @thm:pythagoras, ${C}@tbl:planets${C} gives @tbl:planets and ${C}@fig:waves${C} gives @fig:waves. The numbers update themselves when you add or move things, so they are never out of date.

# Page setup and export {#sec:export}

**Page setup**, in the bar along the bottom of the window, chooses the typeface, paper size, columns, type size, margins, line spacing and page numbers. Your choices are written into the settings block at the very top of the source, between the two ${C}---${C} lines, so they travel with the document. You can edit that block by hand as well; it also holds the title, authors, date and abstract. Next to it, **Syntax help** lists everything you can write, and **History** keeps earlier versions you can go back to.

**Export**, at the top right, gives you the finished document in other forms, such as a PDF of these pages, a Word file, or a \LaTeX{} file ready for pdflatex.

Galley saves your work as you type. **Documents**, at the top left, takes you to the library, which lists everything you have written and is where you start new documents, from a blank page or from a template like this one.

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
| Tab, Shift+Tab | Indent or outdent a list item |
| Tab in a table row | Move to the next cell |

That is the whole tour. When you are ready, start a new document from the library, or clear this one and write your own.

[@knuth1984]: D. E. Knuth. *The \TeX{}book*. Addison-Wesley, 1984.
[@lamport1986]: L. Lamport. *\LaTeX{}: A Document Preparation System*. Addison-Wesley, 1986.
`;

/* 3. Paper ─────────────────────────────────────────────────────────── */
const paper = String.raw`---
title: A Placeholder Title for Your Paper
subtitle: An optional subtitle that says a little more
author: First Author; Second Author
affiliation: Department, Institution; Department, Institution
date: today
font: classic
paper: letter
columns: 1
fontsize: 11pt
tags: paper
---

% Sample content: a research-paper skeleton. Replace the text and keep the structure.
% The two references at the end are placeholders, not real publications. Replace them with your sources.
% For a two-column layout, set columns: 2 above.

::: abstract
State the question, what you did, what you found and why it matters, in four or five sentences. This sample asks how quickly a quantity approaches its limiting value under three conditions. It fits a one-parameter model to each and compares the fitted rates.
:::

# Introduction {#sec:intro}

Open with the problem and why it is worth solving. Summarise what is already known, citing earlier work [@author2020; @writer2021], and say what is missing. End with your contribution: here, we fit a simple saturation model (@sec:method), compare three conditions (@sec:results) and discuss where the model falls short (@sec:discussion).

# Method {#sec:method}

Describe what you did in enough detail for someone else to repeat it. We model the response $y(t)$ of each run as

$$
y(t) = y_\infty \left(1 - e^{-kt}\right),
$$ {#eq:model}

where $y_\infty$ is the limiting value and $k > 0$ is the rate constant. We fitted $k$ to each run by least squares^[Say which software and settings you used, so that others can reproduce the fit.] and report the half-time $t_{1/2} = \ln 2 / k$.

::: theorem Monotone approach {#thm:monotone}
If $k > 0$ and $y_\infty > 0$, the response in @eq:model increases strictly with $t$ and stays below $y_\infty$ for all $t \ge 0$.
:::

::: proof
Differentiating @eq:model gives $y'(t) = k\,y_\infty e^{-kt} > 0$, and $1 - e^{-kt} < 1$ for every finite $t$.
:::

# Results {#sec:results}

@tbl:results lists the fitted rate constants and @fig:response draws the fitted curves. As @thm:monotone requires, every curve rises steadily towards its limit. Condition A reaches half its final value four times sooner than condition C.

Table: Fitted rate constants and half-times (sample values). {#tbl:results}

| Condition | Rate $k$ ($\mathrm{h}^{-1}$) | Half-time $t_{1/2}$ (h) | Runs |
|:--|--:|--:|--:|
| A | 1.00 | 0.69 | 5 |
| B | 0.50 | 1.39 | 5 |
| C | 0.25 | 2.77 | 4 |

${F}plot {#fig:response caption="Fitted response $y/y_\infty$ for conditions A (solid), B (dashed) and C (dotted)."}
domain: 0, 8
range: 0, 1.05
xlabel: time t (h)
ylabel: relative response
A(x) = 1 - exp(-x)
B(x) = 1 - exp(-x/2)
C(x) = 1 - exp(-x/4)
${F}

# Discussion {#sec:discussion}

Say what the results mean and how they compare with earlier work [@author2020]. Then be honest about the limits: a single rate constant cannot describe a delayed start, for instance, and a two-stage model would be the natural next step. Close with the one point you most want readers to remember.

% Placeholder references: replace both with real sources before you share this paper.
[@author2020]: A. Author. Placeholder title of an article. *Journal of Examples*, 12(3):45--67, 2020.
[@writer2021]: B. Writer and C. Writer. *Placeholder Title of a Book*. Example Press, 2021.
`;

/* 4. Problem set ───────────────────────────────────────────────────── */
const problemSet = String.raw`---
title: Problem Set 1
author: Student Name
affiliation: MATH 101 · Course Title · Instructor Name
date: today
font: classic
paper: letter
columns: 1
fontsize: 11pt
tags: homework
---

% Sample content: a homework layout with worked sample problems.
% Course, assignment, student and due date live in the settings above (affiliation, title, author, date).
% Each problem is a ### heading; {-} leaves it unnumbered so "Problem 1" reads cleanly.

\newcommand{\dd}{\,\mathrm{d}}

**Collaborators:** none. **Resources:** lecture notes and the course textbook.

### Problem 1 {-}

Solve the system $x + 2y = 5$, $3x + 4y = 6$ by writing it in matrix form.

**Solution.** In matrix form the system reads

$$
\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}
\begin{pmatrix} x \\ y \end{pmatrix}
=
\begin{pmatrix} 5 \\ 6 \end{pmatrix}.
$$

The determinant is $1 \cdot 4 - 2 \cdot 3 = -2 \neq 0$, so the matrix is invertible and

$$
\begin{pmatrix} x \\ y \end{pmatrix}
= -\frac{1}{2}
\begin{pmatrix} 4 & -2 \\ -3 & 1 \end{pmatrix}
\begin{pmatrix} 5 \\ 6 \end{pmatrix}
= \begin{pmatrix} -4 \\ 9/2 \end{pmatrix}.
$$

Check: $-4 + 2 \cdot \tfrac{9}{2} = 5$ and $3 \cdot (-4) + 4 \cdot \tfrac{9}{2} = 6$.

### Problem 2 {-}

Find the eigenvalues and eigenvectors of $A = \begin{pmatrix} 2 & 1 \\ 1 & 2 \end{pmatrix}$.

**Solution.** The characteristic polynomial is

$$
\det(A - \lambda I) = (2 - \lambda)^2 - 1 = (\lambda - 1)(\lambda - 3),
$$

so the eigenvalues are $\lambda_1 = 1$ and $\lambda_2 = 3$. Solving $(A - \lambda I)\mathbf{v} = \mathbf{0}$ for each one gives the eigenvectors

$$
\mathbf{v}_1 = \begin{pmatrix} 1 \\ -1 \end{pmatrix}, \qquad
\mathbf{v}_2 = \begin{pmatrix} 1 \\ 1 \end{pmatrix}.
$$

### Problem 3 {-}

Evaluate $\displaystyle\int_0^1 x e^x \dd x$.

**Solution.** Integrate by parts with $u = x$ and $\mathrm{d}v = e^x \dd x$:

\begin{align*}
\int_0^1 x e^x \dd x
  &= \left[ x e^x \right]_0^1 - \int_0^1 e^x \dd x \\
  &= e - (e - 1) \\
  &= 1.
\end{align*}

### Problem 4 {-}

Prove that for every integer $n \ge 1$,

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}.
$$ {#eq:sum}

::: proof
We use induction on $n$. For $n = 1$ both sides equal $1$. Suppose @eq:sum holds for some $n \ge 1$. Then

$$
\sum_{k=1}^{n+1} k = \frac{n(n+1)}{2} + (n + 1) = \frac{(n+1)(n+2)}{2},
$$

which is @eq:sum with $n + 1$ in place of $n$. By induction, it holds for every $n \ge 1$.
:::
`;

/* 5. Lecture notes ─────────────────────────────────────────────────── */
const lectureNotes = String.raw`---
title: Lecture 1: Groups
author: Instructor Name
affiliation: Course Code · Term
date: today
font: garamond
paper: letter
columns: 1
fontsize: 11pt
tags: notes
---

% Sample content: lecture notes on a standard topic. Replace them with your own.

\newcommand{\Z}{\mathbb{Z}}

[toc]

# Why groups? {#sec:why}

Symmetry turns up everywhere: in crystals, in equations, in the moves of a puzzle. A group is the algebraic structure that records how symmetries combine. These notes set out the definition, its first consequences, and a counting theorem that already says something surprising.

# Definitions {#sec:defs}

::: definition Group {#def:group}
A *group* is a set $G$ together with an operation that combines any two elements $a, b \in G$ into an element $ab \in G$, such that

1. the operation is associative: $(ab)c = a(bc)$ for all $a, b, c \in G$;
2. there is an *identity* $e \in G$ with $ea = ae = a$ for all $a \in G$;
3. every $a \in G$ has an *inverse* $a^{-1} \in G$ with $aa^{-1} = a^{-1}a = e$.
:::

::: definition Abelian group {#def:abelian}
A group is *abelian* if $ab = ba$ for all $a, b \in G$.
:::

::: example Integers {#ex:integers}
The integers $\Z$ form an abelian group under addition, with identity $0$ and with $-n$ as the inverse of $n$. They do not form a group under multiplication, since $2$ has no integer inverse.
:::

::: example Symmetries of a square {#ex:square}
The eight rotations and reflections of a square form a group under composition. It is not abelian: a quarter turn followed by a reflection is not the same as that reflection followed by the quarter turn.
:::

::: remark
When the operation is addition, as in @ex:integers, we write $a + b$, $0$ and $-a$ in place of $ab$, $e$ and $a^{-1}$.
:::

# First results {#sec:first}

Everything in this section follows from @def:group alone.

::: proposition Uniqueness of the identity {#thm:identity}
A group has exactly one identity element.
:::

::: proof
If $e$ and $e'$ are both identities, then $e = ee' = e'$. The first equality holds because $e'$ is an identity, the second because $e$ is.
:::

\begin{lemma}[Cancellation]\label{thm:cancel}
If $ab = ac$ in a group, then $b = c$.
\end{lemma}

::: proof
Multiply both sides on the left by $a^{-1}$ and use associativity:

$$
b = (a^{-1}a)b = a^{-1}(ab) = a^{-1}(ac) = (a^{-1}a)c = c.
$$
:::

# Lagrange's theorem {#sec:lagrange}

A *subgroup* of $G$ is a subset $H \subseteq G$ that is itself a group under the same operation. For $g \in G$, the *coset* $gH$ is the set of all products $gh$ with $h \in H$.

Two cosets are either equal or disjoint, and by @thm:cancel each one has exactly $|H|$ elements. So a finite group splits into some number $m$ of cosets:

$$
G = g_1H \cup g_2H \cup \cdots \cup g_mH, \qquad |G| = m\,|H|.
$$ {#eq:cosets}

::: theorem Lagrange {#thm:lagrange}
If $H$ is a subgroup of a finite group $G$, then the order $|H|$ divides the order $|G|$.
:::

::: proof
This is the second half of @eq:cosets.
:::

# Exercises {#sec:exercises}

1. Show that each element of a group has exactly one inverse.
2. Show that $(ab)^{-1} = b^{-1}a^{-1}$, and find a group in which $(ab)^{-1} \neq a^{-1}b^{-1}$ for some $a$ and $b$.
3. List the subgroups of $\Z/6\Z$, the integers modulo $6$ under addition, and check that @thm:lagrange holds for each of them.
`;

/* 6. Lab report ────────────────────────────────────────────────────── */
const labReport = String.raw`---
title: Measuring Gravitational Acceleration with a Pendulum
author: Your Name; Lab Partner
date: today
font: classic
paper: letter
columns: 1
fontsize: 11pt
tags: lab
---

% Sample content: a lab report with sample measurements. Replace the data and text with your own.

# Aim {#sec:aim}

To measure the gravitational acceleration $g$ from the period of a simple pendulum at several lengths, and to estimate the uncertainty of the result.

For small swings, a pendulum of length $L$ has period

$$
T = 2\pi \sqrt{\frac{L}{g}},
$$ {#eq:period}

so $T$ grows as $\sqrt{L}$ and $g = 4\pi^2 L / T^2$.

# Apparatus {#sec:apparatus}

- A small, heavy bob on a light, inextensible string
- A clamp stand with a rigid support
- A metre rule, read to $\pm 2$ mm
- A stopwatch (reaction time about $0.1$ s)
- A protractor, to keep the release angle below $10^\circ$

# Method {#sec:method}

1. Clamp the string so the pendulum swings freely, and measure $L$ from the support to the centre of the bob.
2. Pull the bob aside by less than $10^\circ$ and release it without pushing.
3. Time ten complete swings and divide by ten to find $T$.
4. Repeat for five lengths between $0.2$ m and $1.0$ m.

# Results {#sec:results}

Table: Measured periods (sample data). {#tbl:data}

| Length $L$ (m) | Time for 10 swings (s) | Period $T$ (s) |
|--:|--:|--:|
| 0.20 | 9.0 | 0.90 |
| 0.40 | 12.7 | 1.27 |
| 0.60 | 15.5 | 1.55 |
| 0.80 | 18.0 | 1.80 |
| 1.00 | 20.1 | 2.01 |

A least-squares fit of $T = a\sqrt{L}$ to the data in @tbl:data gives $a = 2.009\ \mathrm{s\,m^{-1/2}}$, and so $g = (2\pi / a)^2 = 9.78\ \mathrm{m\,s^{-2}}$. @fig:fit compares the fit with the period expected for $g = 9.81\ \mathrm{m\,s^{-2}}$.

${F}plot {#fig:fit caption="Period against length: the least-squares fit (solid) and the prediction for $g = 9.81\ \mathrm{m\,s^{-2}}$ (dashed)."}
domain: 0, 1.2
xlabel: length L (m)
ylabel: period T (s)
fit(x) = 2.009*sqrt(x)
expected(x) = 2*pi*sqrt(x/9.81)
${F}

# Error analysis {#sec:errors}

Since $g = 4\pi^2 L / T^2$, independent relative uncertainties in $L$ and $T$ combine in quadrature:

$$
\frac{\delta g}{g} = \sqrt{\left(\frac{\delta L}{L}\right)^2 + \left(2\,\frac{\delta T}{T}\right)^2}.
$$ {#eq:error}

For the longest pendulum, $\delta L = 0.002$ m and $\delta T = 0.01$ s (a reaction time of $0.1$ s spread over ten swings), so @eq:error gives $\delta g / g \approx 0.010$ and

$$
g = 9.78 \pm 0.10\ \mathrm{m\,s^{-2}}.
$$

The timing term is the larger of the two, so timing more swings would improve the result most. Systematic effects are smaller: a release angle of $10^\circ$ lengthens the period by about 0.2%, and air resistance and stretching of the string act in the same direction.

# Conclusion {#sec:conclusion}

The measured value $g = 9.78 \pm 0.10\ \mathrm{m\,s^{-2}}$ agrees with the standard value $9.81\ \mathrm{m\,s^{-2}}$ within its uncertainty, and the period followed the $\sqrt{L}$ dependence of @eq:period across the whole range of lengths.
`;

/* 7. Letter ────────────────────────────────────────────────────────── */
// No title in the settings block, so no title block is printed; the sender's
// name is an unnumbered heading that serves as the letterhead (and gives the
// library a name for the document). \\ ends a line within a paragraph.
const letter = String.raw`---
font: serif
paper: letter
columns: 1
fontsize: 11pt
tags: letter
---

% Sample content: every name and address below is a placeholder.

# Alex Rivera {-}

12 Placeholder Street \\
Springfield, ST 00000 \\
alex.rivera@example.com · (555) 555-0134

\today

Jordan Lee \\
Hiring Manager \\
Example Organization \\
34 Sample Avenue \\
Springfield, ST 00000

**Re: Application for the position of Project Coordinator**

Dear Jordan Lee,

Open with one or two sentences that say why you are writing. I am writing to apply for the position of Project Coordinator advertised on your website, and I am glad to enclose my résumé.

Use the middle paragraphs for the substance: what you offer, with one or two specific examples, and why this organization in particular. Keep each paragraph to a single idea.

Close by saying what happens next. I would welcome the chance to talk about the role, and I am available at the email address or telephone number above. Thank you for your time and consideration.

Sincerely,

Alex Rivera
`;

/* 8. Essay ─────────────────────────────────────────────────────────── */
const essay = String.raw`---
title: Notes on a Notebook
subtitle: On keeping a record of one’s days
author: Your Name
date: today
font: garamond
paper: letter
columns: 1
fontsize: 12pt
tags: essay
---

% Sample content: an essay layout with placeholder prose.
% The epigraph and both references are placeholders. Replace them with real sources.

> *A short passage from a work you admire can go here, set apart before the essay begins.* \\
> --- Author Name, *Title of the Work*

# An ordinary habit {-}

For years I carried a small notebook without quite knowing why. It held train times, half-remembered lines, the names of plants, sums that never balanced. None of it seemed worth keeping, and yet I kept it.^[Footnotes like this one are numbered automatically and set at the foot of the page.] Only later did I notice that the notebook remembered things differently from the way I did: it kept the details and dropped the conclusions, where my memory did the reverse.

Writers have long described the notebook as a record less of events than of the person noticing them [@source2019]. That seems right to me. Reading an old page, I rarely learn what happened that day. I learn what I thought was worth writing down, which is a stranger and more useful thing to know.

# What the page remembers {-}

A notebook is patient in a way that a mind is not. It does not tidy its contents into a story, and it does not forget the parts that turned out to be unimportant.[^order] Going back through one is like meeting an earlier self who has not yet heard how things turned out.

[^order]: The entries also keep their order, which memory rarely does. Seeing what came before what is often the most surprising part.

There is a case for keeping notes in the open, where others can read and answer them, and a case for keeping them private [@source2022, p. 41]. I find I need both, but the private kind is the one I would miss.

# Coda {-}

I still carry the notebook. Most of what goes into it will never be read again, and that no longer bothers me. The point was never the reading. It was the small daily act of paying attention, and the page is simply where that attention leaves a mark.

% Placeholder references: replace both with real sources.
[@source2019]: A. Author. *Placeholder Title of a Book*. Publisher Name, 2019.
[@source2022]: B. Author. Placeholder title of an essay. *Name of a Magazine*, 2022.
`;

/* 9. Résumé ────────────────────────────────────────────────────────── */
// The contact line sits in the author field so it is centred under the name.
const resume = String.raw`---
title: Alex Rivera
author: alex.rivera@example.com · (555) 555-0134 · City, State
font: serif
paper: letter
columns: 1
fontsize: 10pt
tags: resume
---

% Sample content: every name, employer, school, date and number below is a placeholder.

# Summary {-}

Project coordinator with six years of experience running schedules, budgets and small teams. Calm under deadlines, careful with detail, and happiest when a plan turns into a finished result.

# Experience {-}

**Senior Project Coordinator**, Example Company \\
*City, State · 2021--present*

- Coordinate a team of five across three concurrent projects, each delivered on schedule.
- Reduced weekly reporting time by 40% by replacing manual spreadsheets with a shared tracker.
- Manage vendor relationships and an annual budget for events and training.

**Project Assistant**, Sample Organization \\
*City, State · 2018--2021*

- Maintained project schedules and prepared materials for weekly client meetings.
- Wrote the onboarding guide now used for every new team member.

# Education {-}

**B.A. in Subject Name**, Placeholder University \\
*City, State · 2014--2018*

# Skills {-}

- **Tools:** spreadsheets, project-tracking software, presentation software
- **Languages:** English (native), Spanish (professional working proficiency)
- **Other:** budgeting, event planning, technical writing
`;

/* 10. Meeting notes ────────────────────────────────────────────────── */
const meetingNotes = String.raw`---
title: Weekly Team Meeting
author: Notes by Jordan Lee
date: today
font: serif
paper: letter
columns: 1
fontsize: 11pt
tags: meeting
---

% Sample content: names, topics and dates below are placeholders.

**Attendees:** Alex Rivera (chair), Jordan Lee (notes), Sam Patel, Morgan Chen \\
**Absent:** Casey Kim

# Agenda {-}

1. Review of last week's action items
2. Launch timeline
3. Budget for the spring workshop
4. Any other business

# Discussion {-}

## Launch timeline {-}

The vendor needs two more weeks for testing. Alex proposed moving the launch rather than shortening the testing period, and everyone agreed.

## Spring workshop {-}

Sam found a venue within the proposed budget. Morgan asked whether the date clashes with the end of term; it does not.

## Any other business {-}

Jordan suggested a short written status update every Friday in place of the Monday check-in.

# Decisions {-}

Table: Decisions made in this meeting. {#tbl:decisions}

| Topic | Decision | Owner |
|:--|:--|:--|
| Launch | Move the launch to the second week of next month | Alex |
| Workshop | Book the proposed venue within budget | Sam |
| Reporting | Replace the Monday check-in with a Friday written update | Jordan |

# Action items {-}

- [ ] **Alex:** confirm the new launch date with the vendor, by Wednesday
- [ ] **Sam:** book the workshop venue, by Friday
- [ ] **Jordan:** send these notes to the wider team, by tomorrow
- [x] **Morgan:** share the draft workshop schedule (done in the meeting)

**Next meeting:** same time next week.
`;

const G = window.Galley || {};

window.GalleyTemplates = [
  { id: 'blank', name: 'Blank', blurb: 'An empty document with a title, your name and today’s date.', src: blank },
  { id: 'welcome', name: 'Welcome to Galley', blurb: 'A short guided tour that shows how to write text, math, theorems, tables, plots and references.', src: welcome },
  { id: 'paper', name: 'Paper', blurb: 'A research paper skeleton with an abstract, the usual sections, an equation, a table, a plot and references.', src: paper },
  { id: 'problem-set', name: 'Problem set', blurb: 'A homework layout with numbered problems, worked solutions, aligned equations and a matrix.', src: problemSet },
  { id: 'lecture-notes', name: 'Lecture notes', blurb: 'Course notes with a contents list, definitions, theorems, proofs, examples and remarks.', src: lectureNotes },
  { id: 'lab-report', name: 'Lab report', blurb: 'A lab write-up with an aim, apparatus, method, data table, fitted plot and error analysis.', src: labReport },
  { id: 'letter', name: 'Letter', blurb: 'A formal letter with a sender block, date, recipient, salutation and closing.', src: letter },
  { id: 'essay', name: 'Essay', blurb: 'An essay in Garamond with an epigraph, unnumbered sections, footnotes and references.', src: essay },
  { id: 'resume', name: 'Résumé', blurb: 'A compact one-page résumé with experience, education and skills.', src: resume },
  { id: 'meeting-notes', name: 'Meeting notes', blurb: 'Notes with attendees, an agenda, a table of decisions and a checklist of action items.', src: meetingNotes },
  { id: 'catenary', name: 'Example: the hanging chain', blurb: 'A finished short paper that shows every feature working.', src: G.SAMPLE || '' }
].filter(t => t.src);   // drop the worked example if core.js did not load
})();
