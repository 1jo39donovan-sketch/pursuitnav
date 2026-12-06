# Extra estate and block names (council open data)

Added to the weekly places list by `extra_places.py`, after the OpenStreetMap
places. Both files are as supplied (PM, 6 December 2026). Don't add another
council's list without the PM's say-so.

| File | Rows | Council and dataset | Licence |
|---|---|---|---|
| `hackney-ogl.csv` | 299 estates, with a point | London Borough of Hackney, "LBH Estates Boundaries" (map2.hackney.gov.uk) | Open Government Licence v3.0 |
| `barnet-blocks-ogl.csv` | 324 blocks, no points | London Borough of Barnet, open.barnet.gov.uk ("Barnet Homes fire risk assessments") | Open Government Licence v3.0 |

Attribution, shown in the app's data credits:

- Contains public sector information licensed under the Open Government Licence v3.0 (London Borough of Hackney).
- Contains public sector information licensed under the Open Government Licence v3.0 (London Borough of Barnet).

**How they're placed**
- **Hackney:** at the council's own point. A row with no point is left out.
- **Barnet:** only from OpenStreetMap data the build already reads. Either the OSM addresses on the street with the row's door numbers ("Addison Way 1-11"), or an OSM block, or the addresses on a street, with the row's name ("Foster Court"). Matches with a postcode must be in the row's postcode sector. A block is placed at the middle of its matches, and only if every match is within 100 m of it; otherwise it's left out.
- **Duplicates:** neither list adds a name OSM already has at the same spot (within 300 m for an estate, 100 m for a block).
