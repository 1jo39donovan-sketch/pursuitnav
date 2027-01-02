"""Rewrites timed road closures Valhalla's map build misreads, as it reads the
plain form: motor_vehicle:conditional = no @ (hours).

Found on 2 January 2027 by checking planned routes against OpenStreetMap:
Standard routes went through Hackney's Mare Street bus gate and along Cornhill
in the hours cars are banned. Valhalla 3.9:

- takes "private @ (07:00-19:00)" (Mare Street, Poultry) as the hours cars are
  let in, rather than the hours they're kept out;
- doesn't read vehicle:conditional (Cornhill, Wentworth Street's market);
- drops a tag with more than one rule, such as "no @ (Mo-Fr 07:00-10:00);
  yes @ permit" (the east Greenwich traffic filters).

A rule it already reads is left alone, and so is anything not understood here.
"""

import re

# Values that shut a road to a car with no permit.
CLOSED = {"no", "private", "permit", "permit_holder"}
# Most specific first: a tag for cars overrides one for all vehicles.
KEYS = ("motorcar", "motor_vehicle", "vehicle", "access")

HOURS = re.compile(r"\b\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\b")
YEAR = re.compile(r"\b20\d{2}\b")
WORD = re.compile(r"[A-Za-z]+")
DAYS_AND_MONTHS = set(
    "Mo Tu We Th Fr Sa Su PH SH off Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
)


def rules(text):
    """'no @ (a; b); yes @ permit' as [('no', 'a; b'), ('yes', 'permit')]."""
    parts, depth, start = [], 0, 0
    for i, ch in enumerate(text):
        depth += (ch == "(") - (ch == ")")
        if ch == ";" and depth == 0:
            parts.append(text[start:i])
            start = i + 1
    parts.append(text[start:])
    out = []
    for part in parts:
        value, at, when = part.partition("@")
        if at:
            when = when.strip()
            if when.startswith("(") and when.endswith(")"):
                when = when[1:-1]
            out.append((value.strip(), when.strip()))
    return out


def hours(when):
    """A closure's hours as Valhalla reads them, or None if they aren't plain days and hours."""
    when = re.sub(r"(-\d{2})(\d{2})\b", r"\1:\2", when)  # "08:15-0915"
    # A year (roadworks long over) would come round again every year.
    if not HOURS.search(when) or YEAR.search(when) or set(WORD.findall(when)) - DAYS_AND_MONTHS:
        return None
    # "Mo-Fr 07:00-10:00;15:00-19:00" means those days for both.
    return re.sub(r"\s*;\s*(?=\d{1,2}:)", ",", when)


def timed_closure(tags):
    """The way's tags with its timed closure in the plain form, or None to leave it alone."""
    if "highway" not in tags:
        return None
    for key in KEYS:
        text = tags.get(f"{key}:conditional")
        if text is None:
            if key in tags:
                return None  # a plain rule for cars overrides a timed one for more than cars
            continue
        if tags.get(key) in CLOSED:
            return None  # shut already: its hours are when someone may use it
        found = rules(text)
        closed = [hours(when) for value, when in found if value in CLOSED]
        if not closed or None in closed:
            return None
        if len(found) == 1 and key != "vehicle" and found[0][0] != "private" and closed[0] == found[0][1]:
            return None  # already plain
        out = {k: v for k, v in tags.items() if k != f"{key}:conditional"}
        out["motor_vehicle:conditional"] = f"no @ ({'; '.join(closed)})"
        return out
    return None


def turn_for_cars(tags):
    """A turn ban's tags without a bicycle copy of it, or None to leave it alone.

    With restriction:bicycle beside restriction, Valhalla applies the ban to
    bicycles only (Euston Road into the Euston Overpass).
    """
    if "restriction" not in tags or "restriction:bicycle" not in tags:
        return None
    return {k: v for k, v in tags.items() if k != "restriction:bicycle"}
