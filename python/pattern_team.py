#!/usr/bin/env python3
"""
pattern_team.py - four reasoning engines in one program. Each works on its own, and
they work together as a team to form a decision on any question, using the fewest steps.

  ENGINE A - the Rule Finder (numbers and records)
      Finds patterns, tests every rule that could explain them, keeps the simplest one
      that fits all the examples, and predicts what comes next.
        python3 pattern_team.py seq 2 4 8 16 32
        python3 pattern_team.py seq "1,1,2,3,5" "2,1,3,4,7"
        python3 pattern_team.py records reports.json --target outcome

  ENGINE B - the Experience Reader (your experiences)
      Reads experiences (one per line; + went well, - went badly, no mark = judged from
      the wording), finds the themes that keep coming back, and explains one general rule.
        python3 pattern_team.py experiences my-experiences.txt

  TEAM - both engines at the same time, on the same experiences
        python3 pattern_team.py team my-experiences.txt
      Engine B reads the experiences and finds its rule. At the same time, Engine A gets
      the experiences as records (which themes each one had, and how it went) plus the
      run of outcomes in order, and finds its own rules independently. Then the team
      compares: when both engines land on the same rule, it is stated with more
      confidence; when they disagree, both are shown with their evidence.

      The engines also feed each other, back and forth until nothing changes:
        Reader → Rule Finder: the themes in every experience, and how the ones you
                              marked + or - went. The Rule Finder learns only from those.
        Rule Finder → Reader: for experiences you didn't mark and whose wording doesn't
                              say how they went, its strongest rules fill in the outcome.
                              The Reader then looks for patterns again with that filled in.

  MEMORY - add --memory FILE to `team` or `experiences`
      Each team run saves the rules both engines agreed on (and the Rule Finder's other strong
      rules) to FILE. Later runs of either engine start from what is remembered.

  ENGINE C - the Interpreter & Advisor
        python3 pattern_team.py guide my-experiences.txt
      Turns the patterns into guidance for future situations ("if you have a choice, include
      a walk"), without changing the general rule, and says what to record next to learn most.

  ENGINE D - the Space Reasoner
        python3 pattern_team.py space "The lamp is 2 m left of the desk. The desk is 3 m left of
            the door. How far is the lamp from the door?"
      Chains spatial facts (left/right, north/south/east/west, in front/behind, above/below,
      with or without distances), answers where things are, and flags contradictions.

  DECIDE - all engines on any question, fewest steps first
        python3 pattern_team.py decide "Should I walk or drive to work?" --experiences notes.txt
        python3 pattern_team.py decide "What comes after 2, 4, 8, 16?"
        python3 pattern_team.py decide "Is the lamp left of the door?" --facts room.txt
      The question goes to the cheapest engine that can answer it; slower steps run only when
      the answer isn't confident yet. Every decision is checked against the general rule,
      unfamiliar things are flagged for clarifying, and the output lists the steps used.

      How DECIDE thinks: a tree of thoughts. Each engine that could answer is a branch, cheapest
      first. Every step is scored (confidence, a format check, and a check against what is already
      known). A promising branch is synthesized into the answer and the search stops; a weak one is
      pruned and the search backtracks to the next branch. The tree is printed with the answer.

  TRAIN - five perspectives and the reward loop
        python3 pattern_team.py train notes.txt --memory memory.json
      The same experiences are seen five ways: the Experience Reader adds up every theme; the
      Rule Finder trusts only its single most decisive rule; Memory looks only backwards in time,
      with recent experiences counting more; Rhythm ignores content and reads only the order of
      outcomes; the Space Reasoner treats experiences as points and follows the nearest ones.
      Each experience you marked is predicted with its outcome hidden. Each perspective searches
      its settings ("lenses") for the one that is right most often while differing from the rest.
      Then the reward loop sets how much to trust each: rewards, group advantage, clipped steps
      pulled back toward equal trust, until it converges. `decide` uses the trained panel.

  SHELL - a terminal for all of it
        python3 pattern_team.py shell --experiences notes.txt --memory memory.json
      [pattern]$ ask Should I walk before work?      [pattern]$ ls rules
      [pattern]$ fact The desk is 2 m left of the door   [pattern]$ record + walked, calm all day

  RECORD - close the loop
        python3 pattern_team.py record my-experiences.txt "+ walked to work, calm all day" --memory memory.json
      With --memory, the outcome verifier checks the result against the decision made earlier.

Standard library only. Nothing leaves your computer.
"""
import argparse
import json
import math
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction as F
from itertools import combinations


# ======================================================================================
# ENGINE A - the Rule Finder
# ======================================================================================

# --------------------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------------------

def fmt(x):
    x = F(x)
    return str(x.numerator) if x.denominator == 1 else f"{x.numerator}/{x.denominator}"


def solve(matrix, rhs):
    """Solve a square linear system exactly. Returns None if it has no single solution."""
    n = len(matrix)
    a = [list(map(F, row)) + [F(b)] for row, b in zip(matrix, rhs)]
    for col in range(n):
        pivot = next((r for r in range(col, n) if a[r][col] != 0), None)
        if pivot is None:
            return None
        a[col], a[pivot] = a[pivot], a[col]
        for r in range(n):
            if r != col and a[r][col] != 0:
                f = a[r][col] / a[col][col]
                a[r] = [x - f * y for x, y in zip(a[r], a[col])]
    return [a[i][n] / a[i][i] for i in range(n)]


def poly_text(coeffs):
    """coeffs[k] is the coefficient of n**k. Returns e.g. 'n^2 + 1'."""
    parts = []
    for k in range(len(coeffs) - 1, -1, -1):
        c = coeffs[k]
        if c == 0:
            continue
        mag = abs(c)
        term = {0: fmt(mag), 1: "n", }.get(k, f"n^{k}")
        if k > 0 and mag != 1:
            term = f"{fmt(mag)}·{term}"
        sign = "-" if c < 0 else "+"
        parts.append((sign, term))
    if not parts:
        return "0"
    text = ("-" if parts[0][0] == "-" else "") + parts[0][1]
    for sign, term in parts[1:]:
        text += f" {sign} {term}"
    return text


# --------------------------------------------------------------------------------------
# Number sequences
# --------------------------------------------------------------------------------------

class Hypothesis:
    """A candidate rule: a family name, its parameters, how many it needs (complexity),
    a human description, and a function that produces the next term."""

    def __init__(self, family, complexity, params, describe, next_term):
        self.family, self.complexity, self.params = family, complexity, params
        self.describe, self.next_term = describe, next_term

    def predict(self, seq, count=3):
        seq = list(seq)
        out = []
        for _ in range(count):
            nxt = self.next_term(seq)
            seq.append(nxt)
            out.append(nxt)
        return out


def differences(seq):
    return [b - a for a, b in zip(seq, seq[1:])]


def sequence_patterns(seq):
    """Stage 1: measure the regularities a person would look for."""
    pats = {}
    d = seq
    for level in range(1, min(4, len(seq) - 1) + 1):
        d = differences(d)
        pats[f"differences level {level}"] = d
        if len(set(d)) == 1:
            break
    if all(x != 0 for x in seq[:-1]):
        pats["ratios"] = [b / a for a, b in zip(seq, seq[1:])]
    for p in range(1, len(seq) // 2 + 1):
        if all(seq[i] == seq[i - p] for i in range(p, len(seq))):
            pats["repeats every"] = p
            break
    return pats


def fit_constant(s):
    if len(s) >= 2 and len(set(s)) == 1:
        c = s[0]
        return Hypothesis("constant", 1, (c,), f"every term is {fmt(c)}", lambda q: c)


def fit_cycle(s):
    for p in range(2, len(s) // 2 + 1):
        if all(s[i] == s[i - p] for i in range(p, len(s))):
            block = tuple(s[:p])
            return Hypothesis("cycle", p, block,
                              f"the block {', '.join(map(fmt, block))} repeats",
                              lambda q, p=p: q[-p])


def fit_polynomial(s, degree):
    """term n (n = 1, 2, 3, ...) is a polynomial of the given degree."""
    need = degree + 1
    if len(s) < need + 1:          # need at least one extra term to TEST the guess
        return None
    rows = [[F(n) ** k for k in range(need)] for n in range(1, need + 1)]
    coeffs = solve(rows, s[:need])
    if coeffs is None or coeffs[-1] == 0:
        return None
    value = lambda n: sum(c * F(n) ** k for k, c in enumerate(coeffs))
    if any(value(n) != s[n - 1] for n in range(1, len(s) + 1)):
        return None
    name = {1: "arithmetic", 2: "quadratic", 3: "cubic"}.get(degree, f"degree-{degree}")
    desc = f"term n = {poly_text(coeffs)}"
    if degree == 1:
        desc += f"  (start at {fmt(s[0])}, add {fmt(coeffs[1])} each time)"
    return Hypothesis(name, need, tuple(coeffs), desc, lambda q: value(len(q) + 1))


def fit_geometric(s):
    if len(s) < 3 or s[0] == 0:
        return None
    r = s[1] / s[0]
    if r in (0, 1) or any(s[i] != s[i - 1] * r for i in range(1, len(s))):
        return None
    return Hypothesis("geometric", 2, (s[0], r),
                      f"start at {fmt(s[0])}, multiply by {fmt(r)} each time",
                      lambda q: q[-1] * r)


def fit_affine(s):
    """each term = p·previous + c  (covers 'double and add one' and similar)."""
    if len(s) < 4:
        return None
    sol = solve([[s[0], 1], [s[1], 1]], [s[1], s[2]])
    if sol is None:
        return None
    p, c = sol
    if p in (0, 1) or c == 0 or any(s[i] != p * s[i - 1] + c for i in range(1, len(s))):
        return None
    sign = "+" if c > 0 else "-"
    return Hypothesis("affine recurrence", 3, (p, c),
                      f"each term = {fmt(p)} × previous {sign} {fmt(abs(c))}",
                      lambda q: p * q[-1] + c)


def fit_recurrence2(s):
    """each term = p·previous + q·the one before  (Fibonacci-like)."""
    if len(s) < 5:
        return None
    sol = solve([[s[1], s[0]], [s[2], s[1]]], [s[2], s[3]])
    if sol is None:
        return None
    p, q = sol
    if q == 0 or any(s[i] != p * s[i - 1] + q * s[i - 2] for i in range(2, len(s))):
        return None
    def part(k, word):
        return word if k == 1 else f"{fmt(k)} × {word}"
    desc = f"each term = {part(p, 'previous')} + {part(q, 'the one before')}".replace("+ -", "- ")
    return Hypothesis("two-term recurrence", 4, (p, q), desc,
                      lambda t: p * t[-1] + q * t[-2])


FITTERS = [fit_constant, fit_geometric, lambda s: fit_polynomial(s, 1),
           lambda s: fit_polynomial(s, 2), fit_affine, fit_cycle,
           lambda s: fit_polynomial(s, 3), fit_recurrence2]


def sequence_hypotheses(seq):
    """Stage 2: every candidate rule that explains every term, simplest first."""
    found = [h for h in (f(seq) for f in FITTERS) if h]
    return sorted(found, key=lambda h: h.complexity)


def analyse_sequences(seqs):
    report = []
    per_seq = []
    for i, seq in enumerate(seqs, 1):
        label = f"Sequence {i}: {', '.join(map(fmt, seq))}" if len(seqs) > 1 else \
                f"Sequence: {', '.join(map(fmt, seq))}"
        report.append(label)
        report.append("  1. Patterns found")
        for name, val in sequence_patterns(seq).items():
            shown = ", ".join(map(fmt, val)) if isinstance(val, list) else f"{val} terms"
            report.append(f"     - {name}: {shown}")
        hyps = sequence_hypotheses(seq)
        per_seq.append(hyps)
        report.append("  2. Predictions about what the pattern means (rules that fit every term)")
        if not hyps:
            report.append("     - none of the known rule types fit exactly; more terms may help")
        for h in hyps:
            nxt = ", ".join(map(fmt, h.predict(seq)))
            report.append(f"     - [{h.family}, {h.complexity} parameter(s)] {h.describe}  → next: {nxt}")
        report.append("")

    # Stage 3: one general rule.
    report.append("3. ONE GENERAL RULE")
    if any(not h for h in per_seq):
        report.append("   No single rule explains every sequence.")
        return "\n".join(report)
    if len(seqs) == 1:
        best = per_seq[0][0]
        report.append(f"   {best.describe}")
        report.append(f"   Applied: the next terms are {', '.join(map(fmt, best.predict(seqs[0])))}")
        if len(per_seq[0]) > 1:
            report.append(f"   (chosen as the simplest of {len(per_seq[0])} rules that fit; "
                          f"add more terms to tell them apart)")
        return "\n".join(report)

    # Several sequences: find a rule family every sequence obeys, preferring identical parameters.
    families = [{h.family: h for h in hyps} for hyps in per_seq]
    shared = [f for f in families[0] if all(f in fam for fam in families[1:])]
    if not shared:
        report.append("   The sequences follow different kinds of rule, so no one rule covers them all:")
        for i, hyps in enumerate(per_seq, 1):
            report.append(f"   - sequence {i}: {hyps[0].describe}")
        return "\n".join(report)
    shared.sort(key=lambda f: (len({fam[f].params for fam in families}) > 1, families[0][f].complexity))
    fam = shared[0]
    rules = [f[fam] for f in families]
    if len({r.params for r in rules}) == 1:
        report.append(f"   Every sequence obeys the same rule: {rules[0].describe}")
    else:
        article = "an" if fam[0] in "aeiou" else "a"
        report.append(f"   Every sequence is {article} {fam} sequence; only the numbers differ:")
        for i, r in enumerate(rules, 1):
            report.append(f"   - sequence {i}: {r.describe}")
    for i, (r, seq) in enumerate(zip(rules, seqs), 1):
        report.append(f"   Applied to sequence {i}: next {', '.join(map(fmt, r.predict(seq)))}")
    return "\n".join(report)


# --------------------------------------------------------------------------------------
# Records (a list of JSON objects)
# --------------------------------------------------------------------------------------

def usable_fields(records, target):
    """Plain fields that can carry a pattern: not the target, not nested, not near-unique ids."""
    fields = []
    keys = {k for r in records for k in r}
    for k in sorted(keys - {target}):
        vals = [r.get(k) for r in records]
        if any(isinstance(v, (dict, list)) for v in vals):
            continue
        if k.lower() == "id" or k.lower().endswith("_id") or k.endswith("Id") or k.lower().endswith("_at") or k.lower() in ("time", "timestamp", "date"):
            continue                        # identifiers and timestamps label records; they don't explain them
        distinct = len(set(map(str, vals)))
        if distinct < 2 or distinct > max(2, 0.8 * len(records)):
            continue
        fields.append(k)
    return fields


def analyse_records(records, target, min_support=2):
    records = [r for r in records if isinstance(r, dict) and target in r]
    if not records:
        return f"No records contain the field '{target}'."
    base = Counter(str(r[target]) for r in records)
    default, default_n = base.most_common(1)[0]
    total = len(records)
    report = [f"{total} records. Explaining '{target}'.",
              "  Overall: " + ", ".join(f"{k} {v}/{total}" for k, v in base.most_common()), ""]

    # Stage 1: patterns - how the target is spread within each field value.
    fields = usable_fields(records, target)
    report.append("1. Patterns found (outcome mix for each field value)")
    groups = defaultdict(Counter)
    for r in records:
        for f in fields:
            if r.get(f) in (None, ""):
                continue                    # a blank value is missing data, not a pattern
            groups[(f, str(r.get(f)))][str(r[target])] += 1
    for (f, v), c in sorted(groups.items()):
        n = sum(c.values())
        report.append(f"   - {f} = {v} ({n}): " + ", ".join(f"{k} {m}" for k, m in c.most_common()))
    report.append("")

    # Stage 2: predictions - "IF field = value THEN target = X", scored.
    # Laplace-corrected confidence stops a 1-for-1 rule beating a 9-for-10 rule.
    classes = len(base)
    rules = []
    for (f, v), c in groups.items():
        n = sum(c.values())
        if n < min_support:
            continue
        outcome, hits = c.most_common(1)[0]
        conf = (hits + 1) / (n + classes)
        lift = (hits / n) / (base[outcome] / total)
        rules.append({"field": f, "value": v, "outcome": outcome, "hits": hits, "n": n,
                      "conf": conf, "lift": lift})
    rules.sort(key=lambda r: (r["conf"], r["lift"], r["n"]), reverse=True)
    report.append("2. Predictions about what the patterns mean (best first)")
    if not rules:
        report.append("   - not enough repeated values to support any rule")
    for r in rules[:8]:
        report.append(f"   - IF {r['field']} = {r['value']} THEN {target} = {r['outcome']}"
                      f"   ({r['hits']}/{r['n']} right, confidence {r['conf']:.2f}, lift {r['lift']:.2f})")
    report.append("")

    # Stage 3: one general rule = the best conditional rule + a default for everything else,
    # checked against all records.
    report.append("3. ONE GENERAL RULE")
    useful = [r for r in rules if r["lift"] > 1.0001]
    if not useful:
        report.append(f"   No field value predicts '{target}' better than guessing the most common "
                      f"value. General rule: {target} = {default} ({default_n}/{total} right).")
        return "\n".join(report)
    best = useful[0]
    other = Counter(str(r[target]) for r in records if str(r.get(best["field"])) != best["value"])
    otherwise = other.most_common(1)[0][0] if other else default
    def apply(r):
        return best["outcome"] if str(r.get(best["field"])) == best["value"] else otherwise
    right = sum(apply(r) == str(r[target]) for r in records)
    report.append(f"   IF {best['field']} = {best['value']} THEN {target} = {best['outcome']}, "
                  f"OTHERWISE {target} = {otherwise}")
    report.append(f"   Applied to all {total} records: {right}/{total} right "
                  f"(guessing '{default}' every time gets {default_n}/{total}).")
    if total < 30:
        report.append("   Few records - treat this as a lead to check, not a proven rule.")
    return "\n".join(report)


# --------------------------------------------------------------------------------------
# Command line
# --------------------------------------------------------------------------------------

def parse_sequences(args):
    """Accept '2 4 8 16' as one sequence, or '"1,2,3" "2,4,6"' as several."""
    if any("," in a for a in args):
        return [[F(x) for x in a.replace(" ", "").split(",") if x] for a in args]
    return [[F(a) for a in args]]


# ======================================================================================
# ENGINE B - the Experience Reader
# ======================================================================================

STOP = set("""a about above after again against all am an and any are as at be because been before being
below between both but by can could did do does doing down during each few for from further had has have
having he her here hers herself him himself his how i if in into is it its itself just me more most my myself
no nor not now of off on once only or other our ours ourselves out over own same she should so some such than
that the their theirs them themselves then there these they this those through to too under until up very was
we were what when where which while who whom why will with would you your yours yourself yourselves got get
went go going day today really felt feel feeling bit lot little thing things still also even much later
""".split())

GOOD_WORDS = set("""good great calm calmer happy happier relaxed smooth smoothly enjoyed fun productive proud
easy easier rested energized energised focused better best laughed love loved nice won success successful
finished helpful helped peaceful glad grateful clear confident excited awesome wonderful well progress
""".split())
BAD_WORDS = set("""bad worse worst tired exhausted angry anxious stressed stress sad upset snapped argued fight
failed late rushed rushing frustrated annoyed lonely sick hurt overwhelmed worried bored awful terrible lost
missed forgot wasted headache cried panic poorly messed
""".split())
NEGATORS = {"not", "no", "never", "didn't", "didnt", "wasn't", "wasnt", "don't", "dont", "couldn't", "couldnt"}


KEEP_WHOLE = {"morning", "evening", "nothing", "something", "everything", "during", "ceiling",
              "news", "bus", "glasses", "always", "sometimes", "series", "class"}


def stem(word):
    """Very small stemmer so 'walk', 'walked' and 'walking' count as one theme."""
    if word in KEEP_WHOLE:
        return word
    for suffix in ("ing", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            word = word[: -len(suffix)]
            break
    if len(word) > 3 and word[-1] == word[-2] and word[-1] not in "aeiouls":
        word = word[:-1]                      # 'runn' -> 'run'
    return word


def words(text):
    return re.findall(r"[a-z']+", text.lower())


def judge(text):
    """Outcome from wording when the person didn't mark it: +1 good, -1 bad, 0 unclear."""
    score, toks = 0, words(text)
    for i, t in enumerate(toks):
        flip = -1 if i and toks[i - 1] in NEGATORS else 1
        if t in GOOD_WORDS:
            score += flip
        elif t in BAD_WORDS:
            score -= flip
    return (score > 0) - (score < 0)


NEGATING = {"skip", "skipped", "skipping", "without", "missed", "miss", "no", "not", "never",
            "didn't", "didnt", "wasn't", "wasnt", "don't", "dont", "couldn't", "couldnt"}


def themes(text):
    """What an experience involved: meaningful words, minus the outcome words themselves
    (otherwise 'calm' would 'predict' feeling calm). 'Skipped my walk' or 'no gym' becomes
    the theme 'no walk' / 'no gym', not 'walk' / 'gym'."""
    out, negate = set(), False
    for t in words(text):
        t = t.strip("'")
        if t in NEGATING:
            negate = True
            continue
        if len(t) < 3 or t in STOP:
            continue
        if t in GOOD_WORDS or t in BAD_WORDS:
            negate = False
            continue
        out.add(("no " if negate else "") + stem(t))
        negate = False
    return out


# --------------------------------------------------------------------------------------
# Stage 1: experiences
# --------------------------------------------------------------------------------------

def load(path):
    raw = open(path, encoding="utf-8").read()
    items = []
    if raw.lstrip().startswith("["):
        for obj in json.loads(raw):
            text = str(obj.get("text", "")).strip()
            mark = str(obj.get("outcome", "")).lower()
            outcome = {"good": 1, "+": 1, "bad": -1, "-": -1, "neutral": 0}.get(mark)
            if text:
                items.append((text, outcome))
    else:
        for line in raw.splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            outcome = None
            if line[0] in "+-":
                outcome, line = (1 if line[0] == "+" else -1), line[1:].strip()
            items.append((line, outcome))
    experiences = []
    for n, (text, outcome) in enumerate(items, 1):
        marked = outcome is not None
        experiences.append({"n": n, "text": text, "themes": themes(text),
                            "outcome": outcome if marked else judge(text), "marked": marked})
    return experiences


# --------------------------------------------------------------------------------------
# Stage 2: patterns
# --------------------------------------------------------------------------------------

def rate(exps):
    """Share of experiences that went well, among those with a clear outcome, smoothed
    (one imaginary good and one imaginary bad) so two lucky examples can't look certain."""
    good = sum(e["outcome"] > 0 for e in exps)
    bad = sum(e["outcome"] < 0 for e in exps)
    return (good + 1) / (good + bad + 2), good, bad


def find_patterns(exps, min_count):
    clear = [e for e in exps if e["outcome"] != 0]
    base, _, _ = rate(clear)
    by_theme = defaultdict(list)
    for e in exps:
        for t in e["themes"]:
            by_theme[t].append(e)

    patterns = []
    def consider(label, members):
        members_clear = [e for e in members if e["outcome"] != 0]
        if len(members) < min_count or len(members_clear) < min_count:
            return
        r, good, bad = rate(members_clear)
        others = [e for e in clear if e not in members_clear]
        r_other = rate(others)[0] if others else base
        # strength: how far the outcome moves when the theme is present, weighted by evidence
        strength = (r - r_other) * (len(members_clear) / (len(members_clear) + 2))
        patterns.append({"label": label, "members": members, "rate": r, "good": good, "bad": bad,
                         "other_rate": r_other, "strength": strength})

    for t, members in by_theme.items():
        consider((t,), members)
    frequent = [t for t, m in by_theme.items() if len(m) >= min_count]
    for a, b in combinations(sorted(frequent), 2):
        both = [e for e in by_theme[a] if b in e["themes"]]
        consider((a, b), both)

    # drop a pair if it adds nothing over its stronger single theme
    singles = {p["label"][0]: p for p in patterns if len(p["label"]) == 1}
    kept = []
    for p in patterns:
        if len(p["label"]) == 2:
            best_single = max((abs(singles[t]["strength"]) for t in p["label"] if t in singles), default=0)
            if abs(p["strength"]) <= best_single + 0.02:
                continue
        kept.append(p)
    kept.sort(key=lambda p: abs(p["strength"]), reverse=True)
    return kept, base


def trend(exps):
    clear = [e for e in exps if e["outcome"] != 0]
    if len(clear) < 6:
        return None
    half = len(clear) // 2
    early, late = rate(clear[:half])[0], rate(clear[half:])[0]
    if abs(late - early) < 0.15:
        return None
    return early, late


# --------------------------------------------------------------------------------------
# Stage 3: one rule, explained
# --------------------------------------------------------------------------------------

def name(label):
    return " and ".join(f"“{t}”" for t in label)


def explain(exps, patterns, base, min_count):
    lines = []
    good = sum(e["outcome"] > 0 for e in exps)
    bad = sum(e["outcome"] < 0 for e in exps)
    unclear = len(exps) - good - bad
    lines.append(f"1. EXPERIENCES: {len(exps)} read — {good} went well, {bad} went badly, {unclear} unclear.")
    sources = Counter(e.get("source", "wording") for e in exps if not e["marked"])
    said = {"wording": "judged from the wording", "rule finder": "filled in by the Rule Finder's rules",
            "memory": "filled in from rules remembered from earlier runs"}
    for src, count in sources.items():
        lines.append(f"   ({count} had no + or - mark, so their outcome was {said.get(src, src)}.)")
    common = Counter(t for e in exps for t in e["themes"]).most_common(8)
    if common:
        lines.append("   Themes that come up most: " + ", ".join(f"{t} ({c})" for t, c in common))
    lines.append("")

    lines.append("2. PATTERNS THAT EMERGE")
    if not patterns:
        lines.append(f"   No theme appears in at least {min_count} experiences with a clear outcome yet.")
    for p in patterns[:6]:
        direction = "better" if p["strength"] > 0 else "worse"
        lines.append(f"   - With {name(p['label'])}: {p['good']} good, {p['bad']} bad "
                     f"→ things tend to go {direction} ({p['rate']:.0%} vs {p['other_rate']:.0%} without)")
    t = trend(exps)
    if t:
        lines.append(f"   - Over time: things went well about {t[0]:.0%} of the time early on and "
                     f"{t[1]:.0%} more recently ({'improving' if t[1] > t[0] else 'getting harder'}).")
    lines.append("")

    lines.append("3. ONE GENERAL RULE")
    meaningful = [p for p in patterns if abs(p["strength"]) >= 0.08]
    if not meaningful:
        lines.append("   No single theme makes a clear difference yet. Keep adding experiences —")
        lines.append("   around 15 to 20, with several that share a theme, usually shows the first real pattern.")
        return "\n".join(lines)
    best = meaningful[0]
    label = name(best["label"])
    if best["strength"] > 0:
        rule = f"When your experiences involve {label}, they tend to go well."
    else:
        rule = f"When your experiences involve {label}, they tend to go badly."
    lines.append(f"   {rule}")
    lines.append(f"   How sure: {best['good'] + best['bad']} experiences back this up "
                 f"({best['good']} good, {best['bad']} bad). Things went well {best['rate']:.0%} "
                 f"of the time with it and {best['other_rate']:.0%} without it.")
    agree = [e for e in best["members"] if (e["outcome"] > 0) == (best["strength"] > 0) and e["outcome"] != 0]
    exceptions = [e for e in best["members"] if e not in agree and e["outcome"] != 0]
    lines.append("   Supported by:")
    for e in agree[:4]:
        lines.append(f"     #{e['n']} {e['text']}")
    if exceptions:
        lines.append("   Exceptions worth a look (what was different here?):")
        for e in exceptions[:3]:
            lines.append(f"     #{e['n']} {e['text']}")
    n = best["good"] + best["bad"]
    if n < 5:
        lines.append("   This is a first lead, based on few experiences. It is a pattern, not proof of cause.")
    else:
        lines.append("   This shows what tends to happen together, not proof that one causes the other.")
    return "\n".join(lines)


# ======================================================================================
# TEAM - both engines at once, then a joint verdict
# ======================================================================================

def experiences_to_records(exps, min_count, trusted_only=False):
    """Hand Engine B's reading to Engine A as plain records: one yes/no field per recurring
    theme, plus how it went. Unclear outcomes are left out; they can't confirm a rule.
    With trusted_only, only experiences you marked + or - are used, so the Rule Finder learns
    from what you said happened, never from its own or the Reader's guesses."""
    counts = Counter(t for e in exps for t in e["themes"])
    keep = sorted(t for t, c in counts.items() if c >= min_count)
    records = []
    for e in exps:
        if e["outcome"] == 0:
            continue
        if trusted_only and not e["marked"]:
            continue
        rec = {f"theme {t}": ("yes" if t in e["themes"] else "no") for t in keep}
        rec["went"] = "well" if e["outcome"] > 0 else "badly"
        records.append(rec)
    return records


def engine_a_rules(records):
    """Engine A's own rules from the records, best first, as data the team can compare."""
    if not records:
        return []
    fields = usable_fields(records, "went")
    base = Counter(r["went"] for r in records)
    total, found = len(records), []
    for f in fields:
        for v in ("yes", "no"):
            group = [r for r in records if r.get(f) == v]
            if len(group) < 2:
                continue
            c = Counter(r["went"] for r in group)
            outcome, hits = c.most_common(1)[0]
            lift = (hits / len(group)) / (base[outcome] / total)
            if lift <= 1.0001:
                continue
            conf = (hits + 1) / (len(group) + len(base))
            found.append({"theme": f.removeprefix("theme "), "present": v == "yes", "went": outcome,
                          "hits": hits, "n": len(group), "conf": conf, "lift": lift})
    # a rule about a theme being PRESENT is easier to act on, so it wins ties
    found.sort(key=lambda r: (r["conf"], r["lift"], r["present"], r["n"]), reverse=True)
    return found


def engine_b_rules(patterns):
    out = []
    for p in patterns:
        if abs(p["strength"]) < 0.08:
            continue
        out.append({"themes": p["label"], "went": "well" if p["strength"] > 0 else "badly",
                    "good": p["good"], "bad": p["bad"], "rate": p["rate"], "other": p["other_rate"]})
    return out


def rhythm_cycle(outcomes):
    """Engine A's cycle test, but only counted when the cycle repeats at least 3 times."""
    clear = [x for x in outcomes if x != 0]
    if len(clear) < 6:
        return None
    for h in sequence_hypotheses(clear):
        if h.family == "constant" or (h.family == "cycle" and len(clear) >= 3 * h.complexity):
            return h, clear
    return None


def as_rule_from_a(a):
    """Engine A may say 'without X things go badly'; restate as the theme's effect when present."""
    if a["present"]:
        return a["theme"], a["went"]
    return a["theme"], ("well" if a["went"] == "badly" else "badly")


MIN_RULE_CONF = 0.65     # a rule must be clearly better than a coin flip to fill in an outcome


def label_with_rules(e, rules):
    """Use theme rules to say how an unmarked experience probably went.
    Each matching rule votes, weighted by how much better than a coin flip it is."""
    vote, used = 0.0, []
    for r in rules:
        if not r.get("present", True) or r["conf"] < MIN_RULE_CONF:
            continue
        has = r["theme"] in e["themes"]
        if has != r.get("present", True):
            continue
        weight = r["conf"] - 0.5
        if weight <= 0:
            continue
        vote += weight if r["went"] == "well" else -weight
        used.append(r)
    if abs(vote) < 0.05:
        return None, []
    return (1 if vote > 0 else -1), used


def load_memory(path):
    if not path:
        return {"rules": [], "runs": 0}
    try:
        with open(path, encoding="utf-8") as fh:
            mem = json.load(fh)
        mem.setdefault("rules", []); mem.setdefault("runs", 0)
        return mem
    except FileNotFoundError:
        return {"rules": [], "runs": 0}
    except (OSError, ValueError) as err:
        sys.exit(f"Couldn't read the memory file {path}: {err}")


def apply_memory(exps, memory):
    """Fill in unmarked experiences from remembered rules before anything else guesses."""
    filled = 0
    for e in exps:
        if e["marked"] or judge(e["text"]) != 0:
            continue                      # what you wrote already says how it went
        outcome, used = label_with_rules(e, memory["rules"])
        if outcome is not None:
            e["outcome"], e["source"] = outcome, "memory"
            filled += 1
    return filled


def save_memory(path, memory, agreed, a_rules):
    """Keep what this run learned. Rules both engines agreed on are kept with their full weight;
    Rule Finder rules that were not confirmed are kept too, but marked as unconfirmed."""
    if not path:
        return
    keep = {}
    for r in memory["rules"]:
        keep[(r["theme"], r.get("present", True))] = r
    for r in a_rules[:10]:
        if not r["present"] and r["conf"] < MIN_RULE_CONF:
            continue
        theme, went = as_rule_from_a(r)
        if (theme, went) not in agreed and r["conf"] < MIN_RULE_CONF:
            continue
        keep[(theme, True)] = {"theme": theme, "present": True, "went": went,
                               "conf": round(r["conf"], 3), "evidence": r["n"],
                               "agreed": (theme, went) in agreed}
    memory["rules"] = sorted(keep.values(), key=lambda r: (not r.get("agreed"), -r["conf"]))
    memory["runs"] = memory.get("runs", 0) + 1
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(memory, fh, indent=2, ensure_ascii=False)


def run_together(*jobs):
    """Run the engines at the same time when the machine allows threads; otherwise (for example in
    Pyodide inside a phone app, which has no threads) run them one after another with the same result."""
    try:
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            futures = [pool.submit(fn, *args) for fn, *args in jobs]
            return [f.result() for f in futures]
    except RuntimeError:
        return [fn(*args) for fn, *args in jobs]


def run_for_app(argv, files):
    """Entry point for The Word: run one command against in-memory files and return
    (output text, updated files). `files` maps names like 'experiences.txt' to their text."""
    import io
    import os
    import tempfile
    from contextlib import redirect_stdout, redirect_stderr
    allowed = {"experiences.txt", "memory.json", "facts.txt"}
    out = io.StringIO()
    with tempfile.TemporaryDirectory() as tmp:
        for fname, text in (files or {}).items():
            if fname in allowed:
                with open(os.path.join(tmp, fname), "w", encoding="utf-8") as fh:
                    fh.write(text)
        args = [os.path.join(tmp, a) if a in allowed else a for a in argv]
        try:
            with redirect_stdout(out), redirect_stderr(out):
                main(args)
        except SystemExit as stop:
            if stop.code not in (None, 0):
                out.write(str(stop.code) + "\n")
        result = {}
        for fname in allowed:
            path = os.path.join(tmp, fname)
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    result[fname] = fh.read()
        text = out.getvalue().replace(tmp + os.sep, "")
    return text, result


def team_analysis(path, min_count, memory_path=None):
    """Run both engines together, trading information until they settle. Returns everything they found."""
    exps = load(path)
    if len(exps) < 3:
        sys.exit("Add at least 3 experiences (10 or more works much better).")
    memory = load_memory(memory_path)
    from_memory = apply_memory(exps, memory)
    exchange = []
    if from_memory:
        exchange.append(f"Memory → Reader: {from_memory} unmarked experience(s) filled in from rules "
                        f"learned in {memory['runs']} earlier run(s).")

    # The engines trade information until neither changes the other's view (at most 5 rounds).
    for round_no in range(1, 6):
        records = experiences_to_records(exps, min_count, trusted_only=True)
        outcomes = [F(e["outcome"]) for e in exps]
        # Both engines work at the same time, each on its own view of the same experiences.
        (patterns, base), a_rules, rhythm = run_together(
            (find_patterns, exps, min_count), (engine_a_rules, records), (rhythm_cycle, outcomes))
        if round_no == 1:
            exchange.append(f"Reader → Rule Finder: themes from {len(exps)} experiences; it learned "
                            f"{len(a_rules)} rule(s) from the {len(records)} with a trusted outcome.")
        # Rule Finder → Reader: label the unmarked experiences with the rules just learned.
        changed = []
        for e in exps:
            if e["marked"] or e.get("source") == "memory" or judge(e["text"]) != 0:
                continue                  # what you wrote already says how it went
            outcome, used = label_with_rules(e, a_rules)
            if outcome is not None and (outcome != e["outcome"] or e.get("source") != "rule finder"):
                if outcome != e["outcome"]:
                    changed.append(e)
                e["outcome"], e["source"] = outcome, "rule finder"
        if changed:
            exchange.append(f"Round {round_no}: Rule Finder → Reader: changed how {len(changed)} unmarked "
                            f"experience(s) went: " + "; ".join(f"#{e['n']} now {'good' if e['outcome'] > 0 else 'bad'}"
                                                              for e in changed[:4]))
        else:
            filled = sum(e.get("source") == "rule finder" for e in exps)
            note = f" ({filled} unmarked experience(s) filled in by the Rule Finder)" if filled and round_no == 1 else ""
            exchange.append(f"Round {round_no}: no further changes{note} — the engines agree, so the exchange stops.")
            break
    b_rules = engine_b_rules(patterns)

    return {"exps": exps, "patterns": patterns, "base": base, "a_rules": a_rules, "b_rules": b_rules,
            "rhythm": rhythm, "records": records, "exchange": exchange, "memory": memory}


def run_team(path, min_count, memory_path=None):
    t = team_analysis(path, min_count, memory_path)
    exps, patterns, base, a_rules, b_rules = t["exps"], t["patterns"], t["base"], t["a_rules"], t["b_rules"]
    rhythm, records, exchange, memory = t["rhythm"], t["records"], t["exchange"], t["memory"]
    out = ["EXCHANGE BETWEEN THE ENGINES"] + ["   " + line for line in exchange] + [""]
    out.append("ENGINE B — Experience Reader")
    out.append("\n".join("   " + l for l in explain(exps, patterns, base, min_count).splitlines()))
    out.append("")
    out.append("ENGINE A — Rule Finder (working from the same experiences as records)")
    if a_rules:
        for a in a_rules[:3]:
            verb = "has" if a["present"] else "does NOT have"
            out.append(f"   - IF an experience {verb} “{a['theme']}” THEN it went {a['went']}"
                       f"  ({a['hits']}/{a['n']} right, confidence {a['conf']:.2f}, lift {a['lift']:.2f})")
    else:
        out.append("   No theme predicts how things went better than guessing.")
    if rhythm:
        h, clear = rhythm
        say = {1: "good", -1: "bad"}
        if h.family == "constant":
            out.append(f"   Rhythm: every experience went the same way ({say[int(h.params[0])]}).")
        else:
            block = " → ".join(say[int(x)] for x in h.params)
            out.append(f"   Rhythm: outcomes repeat in a cycle: {block}. "
                       f"Next one likely {say[int(h.predict(clear, 1)[0])]}.")
    else:
        out.append("   Rhythm: no regular good/bad cycle in the order things happened.")
    out.append("")

    # Joint verdict: a rule counts as confirmed when the OTHER engine independently found
    # the same theme pointing the same way.
    a_view = {}
    for a in a_rules:
        a_view.setdefault(as_rule_from_a(a), a)
    confirmed = [b for b in b_rules if len(b["themes"]) == 1 and (b["themes"][0], b["went"]) in a_view]

    out.append("TEAM VERDICT — one general rule")
    if not a_rules and not b_rules:
        out.append("   Neither engine found a clear pattern yet. Add more experiences, especially ones")
        out.append("   that share a theme, and run the team again.")
    elif confirmed:
        top = confirmed[0]
        theme = top["themes"][0]
        a = a_view[(theme, top["went"])]
        out.append(f"   BOTH ENGINES AGREE: when your experiences involve “{theme}”, they tend to go {top['went']}.")
        out.append(f"   Experience Reader: {top['good']} good, {top['bad']} bad with it "
                   f"({top['rate']:.0%} went well vs {top['other']:.0%} without).")
        out.append(f"   Rule Finder: {a['hits']}/{a['n']} right when it checked the same theme its own way.")
        if len(confirmed) > 1:
            more = ", ".join(f"“{c['themes'][0]}” → {c['went']}" for c in confirmed[1:3])
            out.append(f"   Also confirmed by both, with less evidence: {more}.")
    else:
        out.append("   The engines found different rules, so neither is settled yet:")
        if b_rules:
            b = b_rules[0]
            out.append(f"   - Experience Reader: “{' and '.join(b['themes'])}” goes with things going "
                       f"{b['went']} ({b['good']} good, {b['bad']} bad).")
        if a_rules:
            theme, went = as_rule_from_a(a_rules[0])
            out.append(f"   - Rule Finder: “{theme}” goes with things going {went} "
                       f"({a_rules[0]['hits']}/{a_rules[0]['n']} right).")
        out.append("   Add more experiences that include these themes and run the team again.")
    out.append("   These are patterns in what happened together, not proof that one thing causes another.")
    agreed = {(c["themes"][0], c["went"]) for c in confirmed}
    if memory_path:
        save_memory(memory_path, memory, agreed, a_rules)
        out.append(f"   Saved to {memory_path}: {len(agreed)} agreed rule(s) and the Rule Finder's other rules, "
                   f"for the next run to build on.")
    return "\n".join(out)


# ======================================================================================
# ENGINE C - the Interpreter & Advisor
# Turns what Engines A and B found into guidance, decides questions with it, checks every
# decision against the general rule, says what to learn next, and records results so the
# next run learns from them. The general rule itself is never edited here: it only changes
# when new experiences change what Engines A and B find.
# ======================================================================================

QUESTION_WORDS = set("""should would could will can shall must might may ought do does did is are was were
which what whether better best rather instead option choose pick go today tonight tomorrow morning evening
week now next time try make take have""".split())
SUCCESS_WORDS = {"completed", "complete", "success", "successful", "succeeded", "well", "good", "yes",
                 "pass", "passed", "ok", "done", "won", "win"}


def governing_rule(t):
    """The one general rule both engines agreed on (the strongest confirmed one), or None."""
    a_view = {}
    for a in t["a_rules"]:
        a_view.setdefault(as_rule_from_a(a), a)
    for b in t["b_rules"]:
        if len(b["themes"]) == 1 and (b["themes"][0], b["went"]) in a_view:
            return {"theme": b["themes"][0], "went": b["went"], "b": b, "a": a_view[(b["themes"][0], b["went"])]}
    return None


def theme_evidence(t, memory):
    """Every engine's view of every theme, as (score, weight, source, detail).
    score runs from -1 (goes badly) to +1 (goes well); weight is how many experiences back it."""
    ev = defaultdict(list)
    if t:
        for p in t["patterns"]:
            if len(p["label"]) == 1:
                n = p["good"] + p["bad"]
                ev[p["label"][0]].append((max(-1, min(1, 2 * (p["rate"] - p["other_rate"]))), n,
                                          "Experience Reader", f"{p['good']} good, {p['bad']} bad"))
        seen_a = set()
        for a in t["a_rules"]:                     # best first, so keep only the first per theme
            theme, went = as_rule_from_a(a)
            if theme in seen_a:
                continue
            seen_a.add(theme)
            score = (a["conf"] - 0.5) * 2 * (1 if went == "well" else -1)
            ev[theme].append((score, a["n"], "Rule Finder", f"{a['hits']}/{a['n']} right"))
    for r in memory.get("rules", []):
        score = (r["conf"] - 0.5) * 2 * (1 if r["went"] == "well" else -1)
        ev[r["theme"]].append((score, max(1, r.get("evidence", 1) // 2), "Memory",
                               "agreed in an earlier run" if r.get("agreed") else "from an earlier run"))
    return ev


def records_evidence(records_path, target, good_value):
    """Engine A on a records file: success rate for each field value, compared with overall."""
    if not records_path:
        return {}, None
    with open(records_path, encoding="utf-8") as fh:
        data = json.load(fh)
    data = [r for r in (data if isinstance(data, list) else [data]) if isinstance(r, dict) and target in r]
    if not data:
        return {}, None
    values = Counter(str(r[target]) for r in data)
    good = good_value or next((v for v in values if v.lower() in SUCCESS_WORDS), None)
    if good is None:
        return {}, None
    overall = values[good] / len(data)
    ev = {}
    for f in usable_fields(data, target):
        groups = defaultdict(list)
        for r in data:
            if r.get(f) not in (None, ""):
                groups[str(r[f]).lower()].append(r)
        for v, rows in groups.items():
            rate_ = (sum(str(r[target]) == good for r in rows) + 1) / (len(rows) + 2)
            ev[v] = (max(-1, min(1, 2 * (rate_ - overall))), len(rows), "Rule Finder (records)",
                     f"{f} = {v}: {sum(str(r[target]) == good for r in rows)}/{len(rows)} {good}")
    return ev, good


def option_themes(text):
    return {th for th in themes(text) if th.removeprefix("no ") not in QUESTION_WORDS}


def score_option(text, ev, rec_ev):
    """Combine every engine's evidence about the themes in one option."""
    found, unknown, total, weight, trusted = [], [], 0.0, 0, 0.0
    words_in = set(words(text))
    for th in sorted(option_themes(text)):
        items = list(ev.get(th, []))
        if not items and th.startswith("no "):            # 'skip the walk' = the opposite of 'walk'
            items = [(-s, max(1, w // 2), src, d + ", reversed for not doing it")
                     for s, w, src, d in ev.get(th[3:], [])]
        if not items and not th.startswith("no ") and ("no " + th) in ev:
            items = [(-s, max(1, w // 2), src, d + ", reversed from not doing it")
                     for s, w, src, d in ev["no " + th]]
        if not items:
            unknown.append(th)
        for item in items:
            found.append((th,) + item)
            total += item[0] * item[1] * trust(item[2])   # learned trust in that engine
            trusted += item[1] * trust(item[2])
            weight += item[1]
    for value, item in rec_ev.items():
        if value in words_in or value in text.lower():
            found.append((value,) + item)
            total += item[0] * item[1] * trust(item[2])
            trusted += item[1] * trust(item[2])
            weight += item[1]
    return (total / trusted if trusted else 0.0), weight, found, unknown


def split_question(q):
    """'Should I walk or drive?' -> ['walk', 'drive'];  'Should I walk?' -> ['walk'] (vs not)."""
    body = re.sub(r"[?!.]", "", q.strip().lower())
    body = re.sub(r"^(should|would|could|can|will|do|is|are|shall)\s+(i|we|you)\s+", "", body)
    body = re.sub(r"^(is it better to|which is better[:,]?|what about)\s+", "", body)
    parts = [p.strip() for p in re.split(r"\s+or\s+|\s+vs\.?\s+|\s+versus\s+", body) if p.strip()]
    return parts if len(parts) > 1 else [body]


def confidence_word(weight, found):
    if not found:
        return "none"
    pos = sum(f[2] for f in found if f[1] > 0.05)
    neg = sum(f[2] for f in found if f[1] < -0.05)
    agree = max(pos, neg) / max(1, pos + neg)
    sources = {f[3] for f in found}
    if weight >= 8 and agree >= 0.8 and len(sources) >= 2:
        return "high"
    if weight >= 4 and agree >= 0.65:
        return "medium"
    return "low"


def decide(question, t=None, memory=None, records_path=None, target=None, good_value=None):
    out = []

    # Number questions go to Engine A's sequence solver.
    nums = re.findall(r"-?\d+(?:\.\d+)?(?:/\d+)?", question)
    if len(nums) >= 3 and not t:
        seq = [F(x) for x in nums]
        hyps = sequence_hypotheses(seq)
        if hyps:
            h = hyps[0]
            out.append(f"DECISION: the next number is {fmt(h.predict(seq, 1)[0])}.")
            out.append(f"   Rule Finder: {h.describe}.")
            if len(hyps) > 1:
                out.append(f"   Confidence: medium — {len(hyps)} rules fit; this is the simplest. More numbers would settle it.")
            else:
                out.append("   Confidence: high — only one known rule fits every number.")
        else:
            out.append("DECISION: none — no known rule fits those numbers exactly. More numbers may help.")
        return "\n".join(out), "high"

    memory = memory or {"rules": []}
    ev = theme_evidence(t, memory)
    rec_ev, good = records_evidence(records_path, target, good_value) if records_path else ({}, None)
    if not ev and not rec_ev:
        out.append("DECISION: none yet — there are no experiences, records or memory to decide from.")
        out.append("   Give an experiences file, a memory file, or records to learn from.")
        return "\n".join(out), "none"

    options = split_question(question)
    scored = [(opt,) + score_option(opt, ev, rec_ev) for opt in options]
    unknown = sorted({u for s in scored for u in s[4]})

    if len(options) == 1:
        opt, score, weight, found, _ = scored[0]
        if weight == 0:
            verdict = f"can't decide — nothing I've learned covers “{opt}” yet."
        elif score > 0.1:
            verdict = f"YES — “{opt}” fits what has gone well for you."
        elif score < -0.1:
            verdict = f"NO — “{opt}” fits what has gone badly for you."
        else:
            verdict = f"toss-up — the evidence about “{opt}” points both ways."
        chosen, rejected = (opt if score > 0.1 else None), (opt if score < -0.1 else None)
        best = scored[0]
    else:
        ranked = sorted(scored, key=lambda s: s[1], reverse=True)
        best, second = ranked[0], ranked[1]
        if best[2] == 0 and second[2] == 0:
            verdict = "can't decide — nothing I've learned covers these options yet."
            chosen = rejected = None
        elif best[1] - second[1] < 0.1:
            verdict = f"toss-up between “{best[0]}” and “{second[0]}” — the evidence barely separates them."
            chosen = rejected = None
        else:
            verdict = f"“{best[0]}” — it fits what has gone well for you better than “{second[0]}”."
            chosen, rejected = best[0], second[0]
    out.append(f"DECISION: {verdict}")
    weight_all = sum(s[2] for s in scored)
    found_all = [f for s in scored for f in s[3]]
    if not found_all:
        conf = "none"
    elif "toss-up" in verdict or "can't" in verdict:
        conf = "low"
    else:
        conf = confidence_word(best[2], best[3])
    if found_all:
        out.append(f"   Confidence: {conf} "
                   f"(based on {weight_all} pieces of evidence from {len({f[3] for f in found_all})} source(s))")
    out.append("")

    out.append("WHY — what each engine said")
    for opt, score, weight, found, _ in scored:
        if len(scored) > 1:
            out.append(f"   “{opt}” (score {score:+.2f}):")
        if not found:
            out.append("     - no engine has evidence about this yet")
        for th, s, w, src, detail in found[:6]:
            out.append(f"     - {src}: “{th}” {'helps' if s > 0 else 'hurts'} ({detail})")
    out.append("")

    # Verify against the governing rule - the decision must not contradict it.
    rule = governing_rule(t) if t else None
    if not rule:
        agreed = [r for r in memory.get("rules", []) if r.get("agreed")]
        if agreed:
            rule = {"theme": agreed[0]["theme"], "went": agreed[0]["went"]}
    out.append("CHECK AGAINST YOUR GENERAL RULE")
    if not rule:
        out.append("   No general rule is confirmed by both engines yet, so there is nothing to check against.")
    else:
        out.append(f"   General rule: when your experiences involve “{rule['theme']}”, they tend to go {rule['went']}.")
        chosen_th = option_themes(chosen) if chosen else set()
        rejected_th = option_themes(rejected) if rejected else set()
        conflict = ((rule["went"] == "well" and rule["theme"] in rejected_th) or
                    (rule["went"] == "badly" and rule["theme"] in chosen_th) or
                    (rule["went"] == "well" and "no " + rule["theme"] in chosen_th))
        if conflict:
            out.append("   ⚠ This decision goes against the general rule. Something else outweighed it —")
            out.append("     look at the reasons above before relying on it.")
        elif rule["theme"] in chosen_th or rule["theme"] in rejected_th or ("no " + rule["theme"]) in chosen_th | rejected_th:
            out.append("   ✓ The decision follows the general rule.")
        else:
            out.append("   ✓ The decision doesn't touch the general rule, so there is no conflict.")
    out.append("")

    if unknown:
        out.append("NEEDS CLARIFYING")
        out.append("   Not enough experience with these yet to judge them: " + ", ".join(f"“{u}”" for u in unknown) + ".")
        out.append("   If you try it, record how it went (see `record` below) so I can learn it.")
        out.append("")
    out.append("CLOSE THE LOOP")
    out.append("   After you act, record how it went, e.g.:")
    pick = chosen or options[0]
    out.append(f"   python3 pattern_team.py record my-experiences.txt \"+ {pick}\"   (or \"- ...\" if it went badly)")
    return "\n".join(out), conf


def check_guidance(experiences):
    """Compare explicit completed and skipped checks with the same context."""
    completed = re.compile(r"(?:i )?check(?:ing|ed) (.+?) before (.+)", re.I)
    skipped = re.compile(r"(?:i )?(.+?) without checking (.+)", re.I)
    buckets = defaultdict(lambda: ([], []))
    for experience in experiences:
        if not experience["marked"]:
            continue
        text = " ".join(experience["text"].lower().rstrip(".!?").split())
        match = completed.fullmatch(text)
        if match:
            target, context = match.groups()
            buckets[target, context][0].append(experience)
        else:
            match = skipped.fullmatch(text)
            if match:
                context, target = match.groups()
                buckets[target, context][1].append(experience)

    advice = []
    covered = set()
    for (target, context), (did_check, skipped_check) in buckets.items():
        if not did_check or not skipped_check:
            continue
        well = sum(e["outcome"] > 0 for e in did_check)
        badly = sum(e["outcome"] < 0 for e in skipped_check)
        if well / len(did_check) + badly / len(skipped_check) <= 1:
            continue
        advice.append(
            f"   - Check {target} before {context}. In your saved experiences, "
            f"checking went well {well}/{len(did_check)} times and skipping the check "
            f"went badly {badly}/{len(skipped_check)} times."
        )
        covered.update(e["n"] for e in did_check + skipped_check)
        if len(advice) == 8:
            break
    return advice, covered


def guidance(t, min_count):
    """Pattern interpretation: what the patterns mean for future situations."""
    out = []
    action_advice, covered = check_guidance(t["exps"])
    rule = governing_rule(t)
    if rule and covered:
        support = {e["n"] for e in t["exps"] if rule["theme"] in e["themes"]}
        if support and support <= covered:
            rule = None
    out.append("GENERAL RULE (unchanged by guidance)")
    if rule:
        out.append(f"   When your experiences involve “{rule['theme']}”, they tend to go {rule['went']}.")
    else:
        out.append("   Not confirmed by both engines yet.")
    out.append("")

    out.append("GUIDANCE FOR FUTURE SITUATIONS")
    a_view = {}
    for a in t["a_rules"]:
        a_view.setdefault(as_rule_from_a(a), a)
    lines = list(action_advice)
    for p in t["patterns"]:
        if abs(p["strength"]) < 0.08:
            continue
        if len(p["label"]) == 1 and covered:
            support = {e["n"] for e in t["exps"] if p["label"][0] in e["themes"]}
            if support and support <= covered:
                continue
        label = " + ".join(p["label"])
        n = p["good"] + p["bad"]
        both = len(p["label"]) == 1 and (p["label"][0], "well" if p["strength"] > 0 else "badly") in a_view
        tag = "both engines agree" if both else "Experience Reader only"
        if len(p["label"]) == 2:
            if p["strength"] > 0:
                lines.append(f"   - When you can, combine “{p['label'][0]}” with “{p['label'][1]}”: "
                             f"{p['good']}/{n} went well together ({tag}).")
            else:
                lines.append(f"   - Avoid “{p['label'][0]}” and “{p['label'][1]}” together: "
                             f"{p['bad']}/{n} went badly ({tag}).")
        elif p["label"][0].startswith("no "):
            base_theme = p["label"][0][3:]
            if p["strength"] < 0:
                lines.append(f"   - Don't skip “{base_theme}”: {p['bad']}/{n} times without it went badly ({tag}).")
            else:
                lines.append(f"   - Going without “{base_theme}” has worked: {p['good']}/{n} went well ({tag}).")
        elif p["strength"] > 0:
            lines.append(f"   - If you have a choice, include “{label}”: {p['good']}/{n} went well ({tag}).")
        else:
            lines.append(f"   - If “{label}” comes up, plan around it: {p['bad']}/{n} went badly ({tag}).")
    out.extend(lines[:8] or ["   No pattern is strong enough to give guidance yet."])
    if t["rhythm"]:
        h, clear = t["rhythm"]
        if h.family == "cycle":
            nxt = "good" if h.predict(clear, 1)[0] > 0 else "bad"
            out.append(f"   - Your outcomes have run in a cycle; by that rhythm the next one is likely {nxt}.")
    out.append("")

    # Self-directed learning: what information would most improve the rules next.
    out.append("WHAT TO LEARN NEXT")
    counts = Counter(th for e in t["exps"] for th in e["themes"])
    todo = []
    for p in t["patterns"]:
        n = p["good"] + p["bad"]
        if len(p["label"]) == 1 and abs(p["strength"]) < 0.08 and n >= 2:
            todo.append(f"   - “{p['label'][0]}” is mixed ({p['good']} good, {p['bad']} bad). Note what else was going on next time.")
    if rule:
        exceptions = [e for e in t["exps"] if rule["theme"] in e["themes"] and e["outcome"] != 0
                      and (e["outcome"] > 0) != (rule["went"] == "well")]
        for e in exceptions[:2]:
            todo.append(f"   - #{e['n']} broke the general rule. What was different? Record a similar day to find out.")
    near = [th for th, c in counts.items() if c == min_count - 1 and not th.startswith("no ")]
    if near:
        todo.append("   - Seen only once so far (one more makes them count): " + ", ".join(sorted(near)[:8]) + ".")
    unmarked = sum(not e["marked"] for e in t["exps"])
    if unmarked:
        todo.append(f"   - {unmarked} experience(s) have no + or - mark. Marking them is the fastest way to sharpen every rule.")
    out.extend(todo[:6] or ["   Nothing urgent — keep recording experiences as they happen."])
    return "\n".join(out)


def record(path, line):
    line = line.strip()
    if not line:
        sys.exit("Nothing to record.")
    tip = "" if line[0] in "+-" else "\nTip: start with + (went well) or - (went badly) so the engines can learn from it."
    try:
        existing = open(path, encoding="utf-8").read()
    except FileNotFoundError:
        existing = ""
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(("\n" if existing and not existing.endswith("\n") else "") + line + "\n")
    return f"Recorded in {path}: {line}\nRun `team` or `decide` again and the engines will use it." + tip


# ======================================================================================
# ENGINE D - the Space Reasoner
# Reads facts like "The lamp is 2 m left of the desk" or "The well is north of the barn",
# places everything it can, chains facts together (A left of B, B left of C => A left of C),
# works out exact offsets and distances when there are enough numbers, and spots facts
# that contradict each other.
# ======================================================================================

# relation -> list of (axis, sign). x: west/left(-) to east/right(+); y: south/front(-) to
# north/behind(+); z: below(-) to above(+).
SPATIAL_RELATIONS = {
    "left of": [("x", -1)], "to the left of": [("x", -1)], "west of": [("x", -1)],
    "right of": [("x", 1)], "to the right of": [("x", 1)], "east of": [("x", 1)],
    "north of": [("y", 1)], "behind": [("y", 1)], "south of": [("y", -1)], "in front of": [("y", -1)],
    "above": [("z", 1)], "over": [("z", 1)], "on top of": [("z", 1)], "on": [("z", 1)],
    "below": [("z", -1)], "under": [("z", -1)], "beneath": [("z", -1)], "underneath": [("z", -1)],
    "northeast of": [("y", 1), ("x", 1)], "north-east of": [("y", 1), ("x", 1)],
    "northwest of": [("y", 1), ("x", -1)], "north-west of": [("y", 1), ("x", -1)],
    "southeast of": [("y", -1), ("x", 1)], "south-east of": [("y", -1), ("x", 1)],
    "southwest of": [("y", -1), ("x", -1)], "south-west of": [("y", -1), ("x", -1)],
}
AXIS_WORDS = {"x": ("left of / west of", "right of / east of"),
              "y": ("in front of / south of", "behind / north of"),
              "z": ("below", "above")}
REL_PATTERN = "|".join(sorted((re.escape(r) for r in SPATIAL_RELATIONS), key=len, reverse=True))
UNIT = r"(?:m|meters?|metres?|ft|feet|foot|km|kilometers?|miles?|mi|units?|blocks?|steps?|cm|inches|in|yards?|yd)"
FACT_RE = re.compile(
    rf"^(?:the\s+|a\s+|an\s+)?(?P<a>.+?)\s+(?:is|are|sits|stands|lies)\s+"
    rf"(?:(?P<d>\d+(?:\.\d+)?)\s*{UNIT}?\s+)?(?:directly\s+|just\s+|due\s+)?"
    rf"(?P<rel>{REL_PATTERN})\s+(?:the\s+|a\s+|an\s+)?(?P<b>.+?)$")
NEAR_RE = re.compile(r"^(?:the\s+)?(?P<a>.+?)\s+(?:is|are)\s+(?:right\s+)?(?:next to|beside|near|by)\s+(?:the\s+)?(?P<b>.+?)$")


def norm_obj(s):
    return re.sub(r"^(the|a|an)\s+", "", s.strip().lower()).strip(" ,")


class Space:
    def __init__(self):
        self.edges = {ax: [] for ax in "xyz"}     # (a, b, sign, delta or None): pos[a] - pos[b] has that sign / value
        self.near = set()
        self.objects = set()
        self.facts = []
        self.problems = []
        self.last_chain = None
        self.assumed = False

    def add_fact(self, sentence):
        text = sentence.strip().rstrip(".").strip()
        low = text.lower()
        m = FACT_RE.match(low)
        if m:
            a, b = norm_obj(m["a"]), norm_obj(m["b"])
            dist = float(m["d"]) if m["d"] else None
            parts = SPATIAL_RELATIONS[m["rel"]]
            per_axis = dist / (len(parts) ** 0.5) if dist is not None else None
            for axis, sign in parts:
                self.edges[axis].append((a, b, sign, None if per_axis is None else sign * per_axis))
            if m["rel"] in ("on", "on top of", "under", "underneath", "beneath"):
                for other in ("x", "y"):                       # resting on / under = same spot on the ground
                    self.edges[other].append((a, b, 0, 0.0))
            ground = {ax for ax, _ in parts} & {"x", "y"}
            if dist is not None and len(ground) == 1:
                other = ({"x", "y"} - ground).pop()
                self.edges[other].append((a, b, 0, 0.0))     # "30 m north" = due north
                self.assumed = True
            self.objects |= {a, b}
            self.facts.append(text)
            return True
        m = NEAR_RE.match(low)
        if m:
            a, b = norm_obj(m["a"]), norm_obj(m["b"])
            self.near.add(frozenset((a, b)))
            self.objects |= {a, b}
            self.facts.append(text)
            return True
        return False

    # ---- reasoning -----------------------------------------------------------------
    @staticmethod
    def _chain(graph, src, dst):
        """Fewest-steps chain of facts from src to dst (breadth-first search), or None."""
        prev, frontier = {src: None}, [src]
        while frontier:
            nxt_frontier = []
            for node in frontier:
                for nxt in sorted(graph[node]):
                    if nxt in prev:
                        continue
                    prev[nxt] = node
                    if nxt == dst:
                        path = [dst]
                        while prev[path[-1]] is not None:
                            path.append(prev[path[-1]])
                        return path[::-1]
                    nxt_frontier.append(nxt)
            frontier = nxt_frontier
        return None

    def exact(self, axis, a, b):
        """pos[a] - pos[b] if a chain of measured facts connects them, else None."""
        graph = defaultdict(list)
        for x, y, _, d in self.edges[axis]:
            if d is not None:
                graph[x].append((y, d))      # pos[x] = pos[y] + d
                graph[y].append((x, -d))
        seen, queue = {a: 0.0}, [a]
        while queue:
            node = queue.pop(0)
            for nxt, d in graph[node]:
                val = seen[node] + d         # pos[a]-pos[nxt] = (pos[a]-pos[node]) + (pos[node]-pos[nxt])
                if nxt not in seen:
                    seen[nxt] = val
                    queue.append(nxt)
        return seen.get(b)

    def order(self, axis, a, b):
        """+1 if a is on the positive side of b, -1 if negative, 0 if unknown (chained facts)."""
        greater = defaultdict(set)           # greater[x] = things x is known to be greater than
        for x, y, s, _ in self.edges[axis]:
            if s > 0:
                greater[x].add(y)
            elif s < 0:
                greater[y].add(x)
        up, down = self._chain(greater, a, b), self._chain(greater, b, a)
        self.last_chain = up or (down[::-1] if down else None)
        if up and down:
            return None                      # contradiction
        e = self.exact(axis, a, b)
        if e is not None and abs(e) > 1e-9:
            return 1 if e > 0 else -1
        return 1 if up else -1 if down else 0

    def check(self):
        problems = []
        objs = sorted(self.objects)
        for axis in "xyz":
            for i, a in enumerate(objs):
                for b in objs[i + 1:]:
                    if self.order(axis, a, b) is None:
                        problems.append(f"“{a}” and “{b}” are each said to be {self.word(axis, 1)} the other.")
            # measured chains that disagree
            for x, y, _, d in self.edges[axis]:
                if d is None:
                    continue
                others = [e for e in self.edges[axis] if e != (x, y, _, d) and e[3] is not None]
                saved = self.edges[axis]
                self.edges[axis] = others
                alt = self.exact(axis, x, y)
                self.edges[axis] = saved
                if alt is not None and abs(alt - d) > 1e-6:
                    problems.append(f"The distances given between “{x}” and “{y}” don't add up "
                                    f"({fmt_num(abs(d))} directly, {fmt_num(abs(alt))} via other objects).")
        return sorted(set(problems))

    def word(self, axis, sign):
        compass = any(w in " ".join(self.facts).lower() for w in ("north", "south", "east", "west"))
        names = {("x", 1): ("east of", "right of"), ("x", -1): ("west of", "left of"),
                 ("y", 1): ("north of", "behind"), ("y", -1): ("south of", "in front of"),
                 ("z", 1): ("above", "above"), ("z", -1): ("below", "below")}[(axis, sign)]
        return names[0] if compass else names[1]

    def describe(self, a, b):
        parts, offsets = [], {}
        for axis in "xyz":
            o = self.order(axis, a, b)
            e = self.exact(axis, a, b)
            if e is not None:
                offsets[axis] = e
            if o:
                amount = f"{fmt_num(abs(e))} units " if e is not None else ""
                parts.append(amount + self.word(axis, o))
        return parts, offsets

    def distance(self, a, b):
        offs = {ax: self.exact(ax, a, b) for ax in "xyz"}
        related = [ax for ax in "xyz" if self.order(ax, a, b) or offs[ax] is not None]
        if not related or any(offs[ax] is None for ax in related):
            return None, "unknown"
        d = sum(offs[ax] ** 2 for ax in related) ** 0.5
        return d, ("exact" if len(related) == 3 else "facts")


def fmt_num(x):
    return str(int(round(x))) if abs(x - round(x)) < 1e-9 else f"{x:.2f}".rstrip("0").rstrip(".")


def find_object(space, text):
    text = norm_obj(text)
    if text in space.objects:
        return text
    for o in sorted(space.objects, key=len, reverse=True):
        if o in text or text in o:
            return o
    return None


def looks_spatial(text):
    """Spatial only if a sentence is a spatial fact, or the question asks where/how far."""
    low = text.lower().strip()
    if re.search(r"\bwhere is\b|\bhow far\b", low):
        return True
    probe = Space()
    return any(probe.add_fact(sent) for sent in re.split(r"(?<=[.;!])\s+|\n+", text) if not sent.strip().endswith("?"))


def spatial_answer(text, extra_facts=()):
    """Facts and a question in one go: 'A is left of B. B is left of C. Is A left of C?'"""
    sentences = [s.strip() for s in re.split(r"(?<=[.?!;])\s+|\n+", text) if s.strip()]
    space = Space()
    for f in extra_facts:
        space.add_fact(f)
    questions = []
    for s in sentences:
        if s.endswith("?") or re.match(r"^(is|are|where|how|what|which)\b", s.lower()):
            questions.append(s.rstrip("?").strip())
        elif not space.add_fact(s):
            questions.append(s) if not s.endswith(".") else None
    out = ["ENGINE D — Space Reasoner",
           f"   Facts understood: {len(space.facts)}" + (f" ({len(space.objects)} objects: {', '.join(sorted(space.objects))})" if space.objects else "")]
    unread = [s for s in sentences if not s.endswith("?") and s.rstrip(".").strip() not in space.facts
              and not re.match(r"^(is|are|where|how|what|which)\b", s.lower())]
    for s in unread[:3]:
        out.append(f"   Couldn't read as a spatial fact: “{s}”")
    problems = space.check()
    for p in problems:
        out.append(f"   ⚠ Contradiction: {p}")
    if not questions:
        questions = []
        objs = sorted(space.objects)
        for i, a in enumerate(objs):
            for b in objs[i + 1:]:
                parts, _ = space.describe(a, b)
                if parts:
                    out.append(f"   - {a} is " + " and ".join(parts) + f" {b}")
        return "\n".join(out)
    out.append("")
    for q in questions:
        out.append(f"QUESTION: {q}?")
        out.append("DECISION: " + answer_spatial_question(space, q))
        out.append("")
    if problems:
        out.append("   Some facts contradict each other, so answers that rely on them may be wrong.")
    return "\n".join(out).rstrip()


def answer_spatial_question(space, q):
    low = q.lower().strip()
    m = re.match(rf"^(?:is|are)\s+(?:the\s+)?(.+?)\s+(?:directly\s+)?({REL_PATTERN})\s+(?:the\s+)?(.+)$", low)
    if m:
        a, b = find_object(space, m[1]), find_object(space, m[3])
        if not a or not b:
            missing = m[1] if not a else m[3]
            return f"can't tell — I have no facts about “{norm_obj(missing)}”. Tell me where it is."
        verdicts, chains = [], []
        for axis, sign in SPATIAL_RELATIONS[m[2]]:
            o = space.order(axis, a, b)
            if space.last_chain and len(space.last_chain) > 2:
                chains.append(" → ".join(space.last_chain))
            verdicts.append(None if o is None else (o == sign) if o else "unknown")
        if None in verdicts:
            return "can't tell — the facts contradict each other on this."
        if "unknown" in verdicts:
            return f"can't tell — nothing links {a} and {b} in that direction yet."
        how = (f" Shortest chain of facts: {'; '.join(chains)} ({len(chains[0].split(' → ')) - 1} steps)."
               if chains else " Worked out from the measured facts in the fewest steps.")
        return ("YES" if all(verdicts) else "NO") + f" — {a} is " + " and ".join(space.describe(a, b)[0]) + f" {b}." + how
    m = re.match(r"^where\s+is\s+(?:the\s+)?(.+?)(?:\s+(?:relative to|compared to|from|in relation to)\s+(?:the\s+)?(.+))?$", low)
    if m:
        a = find_object(space, m[1])
        if not a:
            return f"can't tell — I have no facts about “{norm_obj(m[1])}”."
        targets = [find_object(space, m[2])] if m[2] else sorted(space.objects - {a})
        bits = []
        for b in targets:
            if not b:
                return f"can't tell — I have no facts about “{norm_obj(m[2])}”."
            parts, _ = space.describe(a, b)
            if parts:
                bits.append(" and ".join(parts) + f" {b}")
        if any(frozenset((a, b)) in space.near for b in targets if b):
            bits.append("near " + ", ".join(b for b in targets if b and frozenset((a, b)) in space.near))
        return f"{a} is " + "; ".join(bits) + "." if bits else f"nothing links {a} to {'that' if m[2] else 'anything else'} yet."
    m = re.match(r"^how\s+far\s+(?:is|are)\s+(?:the\s+)?(.+?)\s+from\s+(?:the\s+)?(.+)$", low)
    if m:
        a, b = find_object(space, m[1]), find_object(space, m[2])
        if not a or not b:
            return "can't tell — one of those isn't in the facts."
        d, kind = space.distance(a, b)
        if d is None:
            return f"can't tell — the facts give the direction from {a} to {b} but not enough measurements."
        note = " (straight line)"
        if kind == "facts":
            note += ", taking the facts as given: nothing says they differ in any other direction"
        if space.assumed:
            note += "; a measured “north/east/…” is read as due north/east/…"
        return f"{fmt_num(d)} units{note}."
    m = re.match(rf"^what(?:'s| is| are)?\s+(?:directly\s+)?({REL_PATTERN})\s+(?:the\s+)?(.+)$", low)
    if m:
        b = find_object(space, m[2])
        if not b:
            return f"can't tell — I have no facts about “{norm_obj(m[2])}”."
        hits = []
        for a in sorted(space.objects - {b}):
            if all(space.order(axis, a, b) == sign for axis, sign in SPATIAL_RELATIONS[m[1]]):
                hits.append(a)
        return ", ".join(hits) + "." if hits else "nothing I know of."
    return "I couldn't read that as a spatial question. Try “Is A left of B?”, “Where is A?”, or “How far is A from B?”"


# ======================================================================================
# POLICY - how much each engine is trusted. Learned by `train`, used by every decision.
# ======================================================================================

SOURCES = ("Experience Reader", "Rule Finder", "Memory", "Rule Finder (records)")
REFERENCE_POLICY = {s: 1.0 for s in SOURCES}        # the fixed starting point training stays near
POLICY = dict(REFERENCE_POLICY)


def use_policy(memory):
    """Load the learned trust weights from the memory file, if there are any."""
    POLICY.clear()
    POLICY.update(REFERENCE_POLICY)
    POLICY.update(memory.get("policy", {}).get("weights", {}))


def trust(source):
    return POLICY.get(source, 1.0)


# ======================================================================================
# DECIDE - a tree of thoughts, searched best-first with backtracking
#   Receive question -> generate branches (one per engine that could answer it)
#   -> score each step -> promising?  yes: synthesize the answer and stop
#                                     no:  backtrack, prune it, expand the next branch
# Cheaper branches are tried first, so the answer comes in the fewest steps.
# ======================================================================================

CONF_SCORE = {"none": 0.0, "low": 0.35, "medium": 0.6, "high": 0.9}
PROMISING = 0.75


def format_check(body):
    """Reward evaluation, part 1: is this a well-formed, usable answer?"""
    if "DECISION:" not in body:
        return 0.0, "no decision in the answer"
    if "couldn't read that" in body or "can't decide" in body or "DECISION: none" in body:
        return 0.3, "the branch couldn't answer the question"
    return 1.0, "well-formed"


def accuracy_check(body):
    """Reward evaluation, part 2: does the answer hold up against what is already known?"""
    if "goes against the general rule" in body:
        return -0.3, "contradicts the general rule"
    if "⚠ Contradiction" in body:
        return -0.3, "relies on facts that contradict each other"
    if "can't tell" in body:
        return -0.2, "not enough facts"
    return 0.0, "consistent"


def score_step(body, conf):
    fmt_score, fmt_note = format_check(body)
    acc_adj, acc_note = accuracy_check(body)
    score = max(0.0, min(1.0, CONF_SCORE.get(conf, 0.35) * fmt_score + acc_adj))
    return score, f"{conf} confidence, {fmt_note}, {acc_note}"


def decide_tree(question, exp_path=None, memory_path=None, records_path=None,
                target=None, good_value=None, min_count=2, spatial_facts=()):
    memory = load_memory(memory_path)
    use_policy(memory)
    cache = {}

    def run_space():
        body = spatial_answer(question, spatial_facts)
        body = "\n".join(l for l in body.splitlines() if not l.startswith("QUESTION:"))
        conf = "low" if ("can't tell" in body or "Contradiction" in body) else "high"
        return body, conf

    def run_sequence():
        return decide(question)

    def run_memory():
        return decide(question, None, memory, records_path, target, good_value)

    def run_reader():
        exps = load(exp_path)
        apply_memory(exps, memory)
        patterns, _ = find_patterns(exps, min_count)
        t = {"exps": exps, "patterns": patterns, "a_rules": [], "b_rules": engine_b_rules(patterns), "rhythm": None}
        return decide(question, t, memory, records_path, target, good_value)

    def run_panel():
        exps = load(exp_path)
        apply_memory(exps, memory)
        return panel_decide(question, exps, memory)

    def run_team():
        t = team_analysis(exp_path, min_count, memory_path)
        cache["team"] = t
        return decide(question, t, t["memory"], records_path, target, good_value)

    # Generate thought branches: (name, cost, applies?, run)
    numbers = len(re.findall(r"-?\d+(?:\.\d+)?(?:/\d+)?", question)) >= 3
    sequence_q = numbers and (not exp_path or bool(re.search(r"\b(comes? (?:after|next)|next (?:number|term)|sequence|continue)\b", question.lower())))
    q_low = question.lower()
    fact_objects = set()
    for f in spatial_facts:
        probe = Space()
        if probe.add_fact(f):
            fact_objects |= probe.objects
    spatial = looks_spatial(question) or bool(spatial_facts) and (
        bool(re.search(rf"\b({REL_PATTERN})\b", q_low)) or any(o in q_low for o in fact_objects))
    branches = [
        ("Space Reasoner", 1, spatial, run_space),
        ("Rule Finder (sequence)", 1, sequence_q and not spatial, run_sequence),
        ("Memory" + (" + records" if records_path else ""), 1,
         not sequence_q and bool(memory["rules"] or records_path), run_memory),
        ("Experience Reader", 2, bool(exp_path) and not sequence_q, run_reader),
        ("Perspective panel (5 views, learned trust)", 2.5, bool(exp_path) and not sequence_q, run_panel),
        ("Team exchange (Reader ⇄ Rule Finder)", 3, bool(exp_path) and not sequence_q, run_team),
    ]
    live = [b for b in branches if b[2]]
    if not live:
        live = [("Memory", 1, True, run_memory)]
    live.sort(key=lambda b: b[1])                       # cheapest thoughts first

    tree, best = [], None
    for i, (name_, cost, _, run) in enumerate(live, 1):
        body, conf = run()
        score, why = score_step(body, conf)
        if best is None or score > best[1]:
            best = (name_, score, body)
        if score >= PROMISING:
            tree.append((i, name_, score, why, "✓ promising — answer synthesized from this branch"))
            for j, (rest, *_ ) in enumerate(live[i:], i + 1):
                tree.append((j, rest, None, "", "– not needed (pruned before running)"))
            break
        tree.append((i, name_, score, why, "✗ not promising — backtrack, try the next branch"))

    name_, score, body = best
    used = sum(1 for node in tree if node[2] is not None)
    out = [f"QUESTION: {question}", "", "REASONING TREE", f"   └─ {question}"]
    for k, (i, n, s, why, verdict) in enumerate(tree):
        branch = "└─" if k == len(tree) - 1 else "├─"
        score_txt = f" — score {s:.2f} ({why})" if s is not None else ""
        out.append(f"      {branch} [{i}] {n}{score_txt}")
        out.append(f"      {'   ' if k == len(tree) - 1 else '│  '}    {verdict}")
    out.append("")
    if score < PROMISING:
        out.append(f"No branch was fully promising; this is the best one found ({name_}, score {score:.2f}).")
        out.append("")
    out.append(body.rstrip())
    out.append("")
    out.append(f"STEPS USED: {used} of {len(live)} possible")

    # Remember the decision so the verifier can check it when the result is recorded.
    m = re.search(r"DECISION: (?:YES — |NO — )?“(.+?)”", body)
    if memory_path and m and "toss-up" not in body:
        memory.setdefault("decisions", []).append(
            {"question": question, "chosen": m.group(1), "expect": "well" if "NO —" not in body else "badly"})
        memory["decisions"] = memory["decisions"][-50:]
        with open(memory_path, "w", encoding="utf-8") as fh:
            json.dump(memory, fh, indent=2, ensure_ascii=False)
    return "\n".join(out)


def verify_recorded(memory_path, line):
    """Outcome accuracy verifier: when a result is recorded, check it against the decision made earlier."""
    if not memory_path:
        return ""
    memory = load_memory(memory_path)
    went = "well" if line.strip().startswith("+") else "badly" if line.strip().startswith("-") else None
    if not went:
        return ""
    rec_th = themes(line)
    for d in reversed(memory.get("decisions", [])):
        dec_th = themes(d["chosen"])
        if dec_th and len(dec_th & rec_th) >= max(1, len(dec_th) // 2):
            right = d["expect"] == went
            stats = memory.setdefault("verifier", {"right": 0, "wrong": 0})
            stats["right" if right else "wrong"] += 1
            memory["decisions"].remove(d)
            with open(memory_path, "w", encoding="utf-8") as fh:
                json.dump(memory, fh, indent=2, ensure_ascii=False)
            total = stats["right"] + stats["wrong"]
            return (f"\nVerifier: the earlier decision on “{d['question']}” expected it to go {d['expect']}; "
                    f"it went {went} — {'RIGHT' if right else 'WRONG'}. "
                    f"Decisions checked so far: {stats['right']}/{total} right.")
    return ""


# ======================================================================================
# TRAIN - the reward loop
#   For each experience you marked: hide its outcome, let every engine predict it from the
#   other experiences (a group of answers), reward each answer (outcome accuracy + format),
#   compute each engine's advantage over the group, and update the trust weights with a
#   clipped step and a pull back toward the reference weights. Repeat until it converges.
# ======================================================================================

# ======================================================================================
# PERSPECTIVES - five different ways of looking at the same experiences
# Every perspective gets the same history and the same new situation, but attends to a
# different thing, so they can reach different answers. Each has a few "lenses" (settings);
# training searches the lenses to make each perspective accurate AND different from the rest.
# A prediction is +1 (will go well), -1 (will go badly) or 0 (no opinion).
# ======================================================================================

def _sign(v):
    return (v > 1e-9) - (v < -1e-9)


def _clear(history):
    return [h for h in history if h["outcome"] != 0]


def view_reader(th, history, lens):
    """Experience Reader: add up the evidence from every theme in the situation."""
    hist = _clear(history)
    if not hist:
        return 0
    base = sum(h["outcome"] > 0 for h in hist) / len(hist)
    total = 0.0
    for t in th:
        with_t = [h for h in hist if t in h["themes"]]
        if len(with_t) < lens["min_count"]:
            continue
        rate_ = (sum(h["outcome"] > 0 for h in with_t) + 1) / (len(with_t) + 2)
        total += (rate_ - base) * len(with_t)
    return _sign(total)


def view_rule_finder(th, history, lens):
    """Rule Finder: only its single most decisive rule fires (a decision list)."""
    hist = _clear(history)
    if len(hist) < 3:
        return 0
    vocab = Counter(t for h in hist for t in h["themes"])
    common = [t for t, c in vocab.items() if c >= lens["min_support"]]
    tests = [((t,), True) for t in common]
    if lens["absence"]:
        tests += [((t,), False) for t in common]
    if lens["pairs"]:
        tests += [((a, b), True) for a, b in combinations(sorted(common), 2)]
    best = None
    for theme_set, present in tests:
        match = lambda s: all(t in s for t in theme_set) if present else not any(t in s for t in theme_set)
        group = [h for h in hist if match(h["themes"])]
        if len(group) < lens["min_support"]:
            continue
        good = sum(h["outcome"] > 0 for h in group)
        bad = len(group) - good
        conf = (max(good, bad) + 1) / (len(group) + 2)
        if conf > 0.6 and match(th) and (best is None or conf > best[0]):
            best = (conf, 1 if good > bad else -1)
    return best[1] if best else 0


def view_memory(th, history, lens):
    """Memory: only what happened before, with recent experiences counting more."""
    hist = _clear(history)
    if not hist:
        return 0
    n = len(hist)
    total = 0.0
    for age, h in enumerate(reversed(hist)):
        overlap = len(th & h["themes"])
        if not overlap:
            continue
        weight = 0.5 ** (age / lens["half_life"]) if lens["half_life"] else 1.0
        total += weight * overlap * (1 if h["outcome"] > 0 else -1)
    return _sign(total)


def view_rhythm(th, history, lens):
    """Rhythm: ignores what the situation is, and reads only the order of outcomes."""
    hist = _clear(history)
    if len(hist) < 2:
        return 0
    last = hist[-1]["outcome"]
    if lens["mode"] == "streak":
        return 1 if last > 0 else -1
    if lens["mode"] == "swing":
        return -1 if last > 0 else 1
    recent = hist[-lens["window"]:]
    return _sign(sum(1 if h["outcome"] > 0 else -1 for h in recent))


def view_space(th, history, lens):
    """Space Reasoner: experiences are points; the situation takes after its nearest neighbours."""
    hist = _clear(history)
    if not hist or not th:
        return 0
    def closeness(h):
        union = th | h["themes"]
        return len(th & h["themes"]) / len(union) if union else 0.0
    near = sorted(((closeness(h), h) for h in hist), key=lambda x: -x[0])
    near = [(c, h) for c, h in near[:lens["k"]] if c >= lens["min_close"]]
    return _sign(sum(c * (1 if h["outcome"] > 0 else -1) for c, h in near))


def _majority(history):
    hist = _clear(history)
    return _sign(sum(1 if h["outcome"] > 0 else -1 for h in hist))


def _bold_guess(name_, th, history):
    """What a perspective says when its evidence runs out and it is set to commit anyway.
    Each guesses in its own way, so bold guesses stay different from one another."""
    hist = _clear(history)
    if not hist:
        return 0
    if name_ == "Experience Reader":        # any theme at all, even seen once; else the usual outcome
        return view_reader(th, history, {"min_count": 1}) or _majority(history)
    if name_ == "Rule Finder":              # its best rule even if weak; else the usual outcome
        weak = view_rule_finder(th, history, {"min_support": 1, "absence": True, "pairs": False})
        return weak or _majority(history)
    if name_ == "Memory":                   # how the most recent experience went
        return 1 if hist[-1]["outcome"] > 0 else -1
    if name_ == "Rhythm":                   # assume the current streak continues
        return 1 if hist[-1]["outcome"] > 0 else -1 if len(hist) % 2 else _majority(history) or 1
    if name_ == "Space Reasoner":           # the single nearest experience, however far away
        return view_space(th, history, {"k": 1, "min_close": 0.0}) or _majority(history)
    return 0


def _with_boldness(name_, fn):
    def view(th, history, lens):
        call = fn(th, history, lens)
        if call == 0 and lens.get("bold"):
            return _bold_guess(name_, th, history)
        return call
    return view


def _both(lenses):
    return [dict(l, bold=b) for l in lenses for b in (False, True)]


PERSPECTIVES = {
    "Experience Reader": (_with_boldness("Experience Reader", view_reader), _both([{"min_count": m} for m in (1, 2, 3)])),
    "Rule Finder": (_with_boldness("Rule Finder", view_rule_finder),
                    _both([{"min_support": s, "absence": a, "pairs": p}
                           for s in (2, 3) for a in (False, True) for p in (False, True)])),
    "Memory": (_with_boldness("Memory", view_memory), _both([{"half_life": h} for h in (2, 4, 8, 0)])),
    "Rhythm": (_with_boldness("Rhythm", view_rhythm),
               _both([{"mode": "streak"}, {"mode": "swing"}, {"mode": "recent", "window": 3},
                      {"mode": "recent", "window": 5}])),
    "Space Reasoner": (_with_boldness("Space Reasoner", view_space),
                       _both([{"k": k, "min_close": c} for k in (1, 3, 5) for c in (0.1, 0.25)])),
}
PAST_ONLY = {"Memory", "Rhythm"}        # these look only backwards in time, never at later experiences


def default_lenses():
    """Cautious by default: the second basic setting, not bold."""
    out = {}
    for name_, (_, lenses) in PERSPECTIVES.items():
        cautious = [l for l in lenses if not l.get("bold")]
        out[name_] = cautious[min(1, len(cautious) - 1)]
    return out


def lens_text(name_, lens):
    text = _lens_text(name_, lens)
    return text + ("; bold: guesses when unsure" if lens.get("bold") else "; cautious: quiet when unsure")


def _lens_text(name_, lens):
    if name_ == "Experience Reader":
        return f"themes seen at least {lens['min_count']}×"
    if name_ == "Rule Finder":
        extra = [w for w, on in (("absences", lens["absence"]), ("pairs", lens["pairs"])) if on]
        return f"rules with ≥{lens['min_support']} examples" + (" + " + " & ".join(extra) if extra else "")
    if name_ == "Memory":
        return f"recent counts double every {lens['half_life']} experiences" if lens["half_life"] else "all past equally"
    if name_ == "Rhythm":
        return {"streak": "expects streaks", "swing": "expects swings"}.get(lens["mode"], f"majority of last {lens.get('window')}")
    return f"{lens['k']} nearest, closeness ≥ {lens['min_close']}"


def perspective_predict(name_, lens, th, history):
    return PERSPECTIVES[name_][0](th, history, lens)


def panel_vote(th, history, lenses, weights):
    """All five perspectives on one situation; returns (weighted vote, each one's call)."""
    calls = {p: perspective_predict(p, lenses.get(p, default_lenses()[p]), th, history) for p in PERSPECTIVES}
    vote = sum(weights.get(p, 1.0) * c for p, c in calls.items())
    return vote, calls


def train(exp_path, memory_path=None, min_count=2, max_epochs=100, lr=0.5, clip=0.2, kl_beta=0.1,
          diversity=0.25, solo_bonus=2.0, quiet_points=0.0):
    exps = load(exp_path)
    marked = [e for e in exps if e["marked"]]
    if len(marked) < 6:
        sys.exit("Training needs at least 6 experiences marked + or -.")
    memory = load_memory(memory_path)

    # Each case: one marked experience with its outcome hidden. Memory and Rhythm only see the
    # experiences that came before it; the others see every other marked experience.
    cases = []
    for i, e in enumerate(marked):
        cases.append((e, [o for o in marked if o is not e], marked[:i]))
    actual = [1 if e["outcome"] > 0 else -1 for e, _, _ in cases]

    preds = {}                                   # preds[perspective][lens index] = list of calls
    for p, (fn, lenses) in PERSPECTIVES.items():
        preds[p] = []
        for lens in lenses:
            preds[p].append([fn(e["themes"], past if p in PAST_ONLY else others, lens)
                             for e, others, past in cases])

    def points(calls, others):
        """Right = 1 point; right when every other perspective is wrong = solo_bonus points;
        staying quiet = quiet_points; wrong = 0."""
        total = 0.0
        for k, (c, a) in enumerate(zip(calls, actual)):
            if c == 0:
                total += quiet_points
            elif c == a:
                total += solo_bonus if all(o[k] != a for o in others) else 1.0
        return total / len(calls)

    def right(calls):
        return sum(c == a for c, a in zip(calls, actual))

    # 1. Lens search: each perspective picks the setting that is accurate AND different from the others.
    defaults = default_lenses()
    choice = {p: PERSPECTIVES[p][1].index(defaults[p]) for p in PERSPECTIVES}
    for _ in range(3):
        for p in PERSPECTIVES:
            others = [preds[q][choice[q]] for q in PERSPECTIVES if q != p]
            def value(idx):
                calls = preds[p][idx]
                differ = sum(sum(c != o for c, o in zip(calls, oc)) for oc in others) / (len(others) * len(calls))
                return points(calls, others) + diversity * differ
            choice[p] = max(range(len(preds[p])), key=value)
    calls = {p: preds[p][choice[p]] for p in PERSPECTIVES}

    # 2. Reward loop on the trust weights (group advantage, clipped step, pull toward reference).
    weights = {p: 1.0 for p in PERSPECTIVES}
    def team_right(w, cl):
        hits = 0
        for k, a in enumerate(actual):
            vote = sum(w[p] * cl[p][k] for p in cl)
            hits += vote != 0 and _sign(vote) == a
        return hits
    before = team_right(weights, {p: preds[p][PERSPECTIVES[p][1].index(defaults[p])] for p in PERSPECTIVES})
    note = ""
    for epoch in range(1, max_epochs + 1):
        adv_sum = defaultdict(float)
        for k, a in enumerate(actual):
            rewards = {}
            for p in weights:
                c = calls[p][k]
                solo = all(calls[q][k] != a for q in weights if q != p)
                rewards[p] = quiet_points if c == 0 else (solo_bonus if solo else 1.0) if c == a else 0.0
            vals = list(rewards.values())
            mean = sum(vals) / len(vals)
            std = (sum((v - mean) ** 2 for v in vals) / len(vals)) ** 0.5
            for p, r in rewards.items():
                adv_sum[p] += (r - mean) / (std + 1e-6)
        change = 0.0
        for p in weights:
            # step grows with the advantage (so bonus points move trust further) but never past the clip
            step = math.log(1 + clip) * math.tanh(lr * adv_sum[p] / len(actual))
            new = math.exp(math.log(weights[p]) + step - kl_beta * math.log(weights[p]))
            change = max(change, abs(math.log(new / weights[p])))
            weights[p] = new
        if change < 0.01:
            note = f"   Converged after {epoch} epoch(s)."
            break
    else:
        note = f"   Stopped after {max_epochs} epochs."
    after = team_right(weights, calls)

    n = len(actual)
    out = ["TRAINING — five perspectives on the same experiences",
           f"   {n} marked experiences, each predicted with its own outcome hidden.",
           "   Memory and Rhythm only see what came before each one, so nothing is predicted from hindsight.", "",
           f"   Points: right = 1, right when every other perspective is wrong = {fmt_num(solo_bonus)}, "
           f"staying quiet = {fmt_num(quiet_points)}, wrong = 0.", "",
           "1. LENS SEARCH — each perspective found the setting that scores most while differing from the rest"]
    for p in PERSPECTIVES:
        lens = PERSPECTIVES[p][1][choice[p]]
        c = calls[p]
        out.append(f"   {p:<18} {right(c):>2}/{n} right, {sum(x == 0 for x in c):>2} no opinion   lens: {lens_text(p, lens)}")
    out.append("")
    out.append("2. HOW DIFFERENT THE PERSPECTIVES ARE (share of experiences where two give different answers)")
    names = list(PERSPECTIVES)
    pairs_txt = []
    for i, p in enumerate(names):
        for q in names[i + 1:]:
            d = sum(a != b for a, b in zip(calls[p], calls[q])) / n
            pairs_txt.append((d, f"{p} vs {q}"))
    for d, txt in sorted(pairs_txt, reverse=True)[:5]:
        out.append(f"   {d:>4.0%}  {txt}")
    same = [txt for d, txt in pairs_txt if d == 0]
    if same:
        out.append("   Still identical: " + "; ".join(same) + " — more varied experiences will separate them.")
    bold = [p for p in PERSPECTIVES if PERSPECTIVES[p][1][choice[p]].get("bold")]
    out.append(f"   Chose to guess when unsure: {', '.join(bold) if bold else 'none'}.")
    unique = []
    for k, a in enumerate(actual):
        right_ones = [p for p in names if calls[p][k] == a]
        if len(right_ones) == 1:
            unique.append((right_ones[0], cases[k][0]))
    out.append(f"   Solo saves (only one perspective right): {len(unique)}.")
    if unique:
        out.append("   Only one perspective got these right — its unique view mattered:")
        for p, e in unique[:4]:
            out.append(f"     #{e['n']} {e['text']}  ← {p}")
    out.append("")
    out.append("3. LEARNED TRUST WEIGHTS (reward loop: group advantage, clipped steps, pulled toward 1.00)")
    out.append(note)
    for p, w in sorted(weights.items(), key=lambda kv: -kv[1]):
        out.append(f"   {p:<18} {w:.2f}")
    out.append(f"   Panel accuracy: {after}/{n} with the learned lenses and weights "
               f"(was {before}/{n} with default settings and equal trust).")
    out.append("   The lenses were picked using these same hidden-outcome tests, so the scores may be a little")
    out.append("   flattering; the outcome verifier's tally on real decisions (`ls decisions`) is the honest check.")
    if n < 20:
        out.append("   Few experiences — the lenses and weights will steady as you record more.")
    if memory_path:
        memory["policy"] = {"weights": weights, "trained_on": n, "solo_bonus": solo_bonus,
                            "quiet_points": quiet_points,
                            "lenses": {p: PERSPECTIVES[p][1][choice[p]] for p in PERSPECTIVES}}
        with open(memory_path, "w", encoding="utf-8") as fh:
            json.dump(memory, fh, indent=2, ensure_ascii=False)
        out.append(f"   Saved to {memory_path}; the perspective panel in `decide` now uses them.")
    else:
        out.append("   Not saved — add --memory FILE to keep them.")
    return "\n".join(out)


def panel_decide(question, exps, memory):
    """The five perspectives, with their learned lenses and trust, decide the question together."""
    pol = memory.get("policy", {})
    lenses = {**default_lenses(), **pol.get("lenses", {})}
    weights = {p: 1.0 for p in PERSPECTIVES}
    weights.update({p: w for p, w in pol.get("weights", {}).items() if p in PERSPECTIVES})
    history = [e for e in exps if e["outcome"] != 0]
    options = split_question(question)
    total_w = sum(weights.values())
    rows = []
    for opt in options:
        th = option_themes(opt)
        vote, calls = panel_vote(th, history, lenses, weights)
        rows.append((opt, vote, calls))
    out = []
    if len(rows) == 1:
        opt, vote, calls = rows[0]
        lean = vote / total_w
        verdict = (f"YES — “{opt}” fits what has gone well for you." if lean > 0.15 else
                   f"NO — “{opt}” fits what has gone badly for you." if lean < -0.15 else
                   f"toss-up — the perspectives are split on “{opt}”.")
        strength = abs(lean)
    else:
        rows.sort(key=lambda r: -r[1])
        gap = (rows[0][1] - rows[1][1]) / total_w
        verdict = (f"“{rows[0][0]}” — the perspectives favour it over “{rows[1][0]}”." if gap > 0.15
                   else f"toss-up between “{rows[0][0]}” and “{rows[1][0]}”.")
        strength = gap / 2
    voiced = sum(c != 0 for _, _, calls in rows for c in calls.values())
    conf = "high" if strength >= 0.5 and voiced >= 3 else "medium" if strength >= 0.3 else "low"
    if "toss-up" in verdict:
        conf = "low"
    out.append(f"DECISION: {verdict}")
    out.append(f"   Confidence: {conf} (weighted agreement {strength:.0%} across {len(PERSPECTIVES)} perspectives)")
    out.append("")
    out.append("WHY — what each perspective saw" + ("" if pol.get("weights") else " (untrained: run `train` to tune them)"))
    say = {1: "goes well", -1: "goes badly", 0: "no opinion"}
    for opt, vote, calls in rows:
        if len(rows) > 1:
            out.append(f"   “{opt}”:")
        for p, c in calls.items():
            out.append(f"     - {p:<18} {say[c]:<11} (trust {weights[p]:.2f}; {lens_text(p, lenses[p])})")
    return "\n".join(out), conf


# ======================================================================================
# SHELL - a terminal to talk to all the engines
# ======================================================================================

SHELL_HELP = """Commands:
  ask <question>          decide a question (tree search, fewest steps)
  tree                    show the reasoning tree of the last answer
  fact <sentence>         add a spatial fact, e.g. fact The desk is 2 m left of the door
  record <+/- text>       add how something went (and check it against an earlier decision)
  ls [rules|facts|experiences|policy|decisions]   list what the program knows
  guide                   guidance from the patterns, and what to learn next
  train                   run the reward loop and update the trust weights
  use experiences <file>  |  use memory <file>
  help  |  exit"""


def shell(exp_path=None, memory_path=None, min_count=2):
    state = {"exp": exp_path, "mem": memory_path or "pattern_memory.json", "facts": [], "last": ""}
    print("Pattern Team shell. Type help for commands.")
    while True:
        try:
            line = input("[pattern]$ ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return
        if not line:
            continue
        cmd, _, arg = line.partition(" ")
        cmd, arg = cmd.lower(), arg.strip()
        try:
            if cmd in ("exit", "quit"):
                return
            elif cmd == "help":
                print(SHELL_HELP)
            elif cmd == "ask":
                state["last"] = decide_tree(arg, state["exp"], state["mem"], min_count=min_count,
                                            spatial_facts=tuple(state["facts"]))
                text = state["last"]
                print(text[text.index("REASONING TREE"):].split("\n\n", 1)[1] if "REASONING TREE" in text else text)
            elif cmd == "tree":
                t = state["last"]
                print(t[t.index("REASONING TREE"):].split("\n\n")[0] if "REASONING TREE" in t else "Nothing asked yet.")
            elif cmd == "fact":
                probe = Space()
                if probe.add_fact(arg):
                    state["facts"].append(arg)
                    print(f"Fact {len(state['facts'])} added.")
                else:
                    print("Couldn't read that as a spatial fact. Try: The lamp is 2 m left of the desk")
            elif cmd == "record":
                if not state["exp"]:
                    print("Choose a file first: use experiences my-notes.txt")
                else:
                    print(record(state["exp"], arg) + verify_recorded(state["mem"], arg))
            elif cmd == "ls":
                what = arg or "all"
                mem = load_memory(state["mem"])
                if what in ("all", "rules"):
                    print(f"rules/ ({len(mem['rules'])})")
                    for r in mem["rules"]:
                        print(f"   {r['theme']:<16} → {r['went']:<6} conf {r['conf']:.2f}{'  agreed' if r.get('agreed') else ''}")
                if what in ("all", "facts"):
                    print(f"facts/ ({len(state['facts'])})")
                    for f in state["facts"]:
                        print(f"   {f}")
                if what in ("all", "experiences"):
                    exps = load(state["exp"]) if state["exp"] else []
                    print(f"experiences/ ({len(exps)})" + ("" if state["exp"] else "  — use experiences <file>"))
                    for e in exps[-10:]:
                        mark = "+" if e["outcome"] > 0 else "-" if e["outcome"] < 0 else "?"
                        print(f"   #{e['n']:<3} {mark} {e['text']}")
                if what in ("all", "policy"):
                    use_policy(mem)
                    print("policy/  " + "  ".join(f"{s}={POLICY[s]:.2f}" for s in SOURCES[:3]))
                if what in ("all", "decisions"):
                    ds = mem.get("decisions", [])
                    v = mem.get("verifier", {})
                    print(f"decisions/ ({len(ds)} waiting for a result; verified {v.get('right', 0)} right, {v.get('wrong', 0)} wrong)")
                    for d in ds[-5:]:
                        print(f"   {d['question']}  → {d['chosen']}")
            elif cmd == "guide":
                if not state["exp"]:
                    print("Choose a file first: use experiences my-notes.txt")
                else:
                    print(guidance(team_analysis(state["exp"], min_count, state["mem"]), min_count))
            elif cmd == "train":
                if not state["exp"]:
                    print("Choose a file first: use experiences my-notes.txt")
                else:
                    print(train(state["exp"], state["mem"], min_count))
            elif cmd == "use":
                kind, _, path = arg.partition(" ")
                if kind.startswith("exp"):
                    state["exp"] = path.strip()
                    print(f"Experiences: {state['exp']}")
                elif kind.startswith("mem"):
                    state["mem"] = path.strip()
                    print(f"Memory: {state['mem']}")
                else:
                    print("use experiences <file>  or  use memory <file>")
            else:
                print(f"Unknown command: {cmd}. Type help.")
        except SystemExit as err:
            print(err)
        except (OSError, ValueError) as err:
            print(f"Error: {err}")


# ======================================================================================
# Command line
# ======================================================================================

def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="mode", required=True)
    s = sub.add_parser("seq", help="Engine A: number sequence(s)")
    s.add_argument("numbers", nargs="+")
    r = sub.add_parser("records", help="Engine A: JSON list of objects")
    r.add_argument("file")
    r.add_argument("--target", required=True, help="field to explain")
    r.add_argument("--min-support", type=int, default=2)
    for name_, help_ in (("experiences", "Engine B: experiences file"),
                         ("team", "both engines together on an experiences file")):
        e = sub.add_parser(name_, help=help_)
        e.add_argument("file", help="text file (one experience per line) or JSON list")
        e.add_argument("--min-count", type=int, default=2,
                       help="how many experiences a theme needs before it counts (default 2)")
        e.add_argument("--memory", metavar="FILE",
                       help="shared memory file: rules learned in earlier runs are used, and team runs add to it")
    q = sub.add_parser("decide", help="all engines: decide a question, using the fewest steps")
    q.add_argument("question", help="e.g. \"Should I walk or drive?\", \"Is the lamp left of the door?\"")
    q.add_argument("--experiences", metavar="FILE", help="your experiences file")
    q.add_argument("--memory", metavar="FILE", help="shared memory file from earlier team runs")
    q.add_argument("--records", metavar="FILE", help="JSON records to learn from as well")
    q.add_argument("--target", help="field in the records that says how things went")
    q.add_argument("--good", help="which value of --target counts as success (guessed if left out)")
    q.add_argument("--facts", metavar="FILE", help="spatial facts, one per line")
    q.add_argument("--min-count", type=int, default=2)
    g = sub.add_parser("guide", help="Interpreter: turn patterns into guidance, and say what to learn next")
    g.add_argument("file")
    g.add_argument("--memory", metavar="FILE")
    g.add_argument("--min-count", type=int, default=2)
    sp = sub.add_parser("space", help="Space Reasoner: spatial facts and questions")
    sp.add_argument("text", help="facts and questions, e.g. \"A is left of B. B is left of C. Is A left of C?\"")
    sp.add_argument("--facts", metavar="FILE", help="more facts, one per line")
    rc = sub.add_parser("record", help="close the loop: add how something went to your experiences file")
    rc.add_argument("file")
    rc.add_argument("line", help="e.g. \"+ walked before work, calm all day\"")
    rc.add_argument("--memory", metavar="FILE", help="check the result against an earlier decision")
    tr = sub.add_parser("train", help="reward loop: learn how much to trust each engine")
    tr.add_argument("file", help="experiences file with + and - marks")
    tr.add_argument("--memory", metavar="FILE", help="where to save the learned weights")
    tr.add_argument("--min-count", type=int, default=2)
    tr.add_argument("--bonus", type=float, default=2.0,
                    help="points for being right when every other perspective is wrong (default 2)")
    tr.add_argument("--quiet-points", type=float, default=0.0,
                    help="points for having no opinion (default 0, so uncertainty is a chance to bet)")
    sh = sub.add_parser("shell", help="interactive terminal for all the engines")
    sh.add_argument("--experiences", metavar="FILE")
    sh.add_argument("--memory", metavar="FILE", help="default: pattern_memory.json")
    sh.add_argument("--min-count", type=int, default=2)
    a = p.parse_args(argv)

    def read_facts(path):
        if not path:
            return ()
        try:
            return tuple(l.strip() for l in open(path, encoding="utf-8") if l.strip() and not l.startswith("#"))
        except OSError as err:
            sys.exit(f"Couldn't read {path}: {err}")

    if a.mode == "decide":
        if a.records and not a.target:
            sys.exit("With --records, say which field tells how things went: --target FIELD")
        try:
            print(decide_tree(a.question, a.experiences, a.memory, a.records, a.target, a.good,
                                      a.min_count, read_facts(a.facts)))
        except (OSError, ValueError) as err:
            sys.exit(f"Couldn't read an input file: {err}")
        return
    if a.mode == "guide":
        try:
            t = team_analysis(a.file, a.min_count, a.memory)
        except (OSError, ValueError) as err:
            sys.exit(f"Couldn't read {a.file}: {err}")
        print(guidance(t, a.min_count))
        return
    if a.mode == "space":
        print(spatial_answer(a.text, read_facts(a.facts)))
        return
    if a.mode == "record":
        print(record(a.file, a.line) + verify_recorded(a.memory, a.line))
        return
    if a.mode == "train":
        try:
            print(train(a.file, a.memory, a.min_count, solo_bonus=a.bonus, quiet_points=a.quiet_points))
        except (OSError, ValueError) as err:
            sys.exit(f"Couldn't read {a.file}: {err}")
        return
    if a.mode == "shell":
        shell(a.experiences, a.memory, a.min_count)
        return


    if a.mode == "seq":
        try:
            seqs = parse_sequences(a.numbers)
        except (ValueError, ZeroDivisionError):
            sys.exit("Numbers only, please (whole numbers, decimals or fractions like 3/4).")
        if any(len(x) < 3 for x in seqs):
            sys.exit("Give at least 3 terms per sequence (5 or more lets the rule be tested properly).")
        print(analyse_sequences(seqs))
    elif a.mode == "records":
        try:
            with open(a.file, encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError) as err:
            sys.exit(f"Couldn't read {a.file}: {err}")
        print(analyse_records(data if isinstance(data, list) else [data], a.target, a.min_support))
    else:
        try:
            if a.mode == "team":
                print(run_team(a.file, a.min_count, a.memory))
            else:
                exps = load(a.file)
                if len(exps) < 3:
                    sys.exit("Add at least 3 experiences (10 or more works much better).")
                if a.memory:
                    apply_memory(exps, load_memory(a.memory))
                patterns, base = find_patterns(exps, a.min_count)
                print(explain(exps, patterns, base, a.min_count))
        except (OSError, ValueError) as err:
            sys.exit(f"Couldn't read {a.file}: {err}")


if __name__ == "__main__":
    main()
