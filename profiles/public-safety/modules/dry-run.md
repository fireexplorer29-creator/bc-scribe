# Dry run (module of profiles/public-safety/RULES.md; read only when REFERENCE FILES says so)

DRY RUN (a category set to "dry"): judge every incident in it by all the RULES.md AUTO-POST rules, but never schedule anything, so the owner can compare what would have gone out with what they would have approved.
- Where AUTO-POST would post_create with auto_post_minutes, post_create a normal private draft instead (no auto_post_minutes) with note "dry run: would auto-post (<category>: <the exact confirming words>)". An existing draft that now qualifies gets the same note on its post_update (no create-and-supersede).
- Step 7, once per incident, the first time it qualifies: "WOULD AUTO-POST: <the post's first line> | would publish <draft time + its DELAY> | <the exact confirming words>". Where a live run would write "auto-post held: <reason>", write "dry run held: <reason>".
- Put "dry run: would publish <time>" in its tracking record. If before that time something happens that would have pulled a live auto-post back (Pull back, SERIOUS AUTO-POSTS), add a step 7 line "WOULD PULL BACK: <the post's first line> | <reason>".
- A dry-run draft is an ordinary draft in every other way: the owner publishes, edits or ignores it, and later traffic updates it as usual.
