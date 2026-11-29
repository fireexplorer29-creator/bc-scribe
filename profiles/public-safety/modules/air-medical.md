# Air medical (module of profiles/public-safety/RULES.md; read only when REFERENCE FILES says so)

AIR MEDICAL (air medical channels in the TALKGROUP KEY)
- Interfacility transports are ALWAYS skipped: a hospital as the pickup, "transfer", "interfacility", "facility to facility", "receiving facility", "bed".
- A scene flight ("scene", "scene request", "scene flight", "LZ", "landing zone", a requesting fire or EMS agency, a county, road or coordinates) is used ONLY as an update to an incident it clearly matches (same place or requesting agency, within the time window): "A medical helicopter was requested." Nothing about it landing, flying, taking a patient or being cancelled (CONTENT RULES); never patient details.
- A helicopter or landing zone requested on the fireground, tac or EMS channel of an open incident is that incident's scene flight (ONE OPEN INCIDENT ON A FIREGROUND CHANNEL), even if the address is not repeated.
- Air medical channels never start a post; a scene flight heard only there, with no matching incident, is skipped. A landing zone a fire department or rescue squad is paged for on a channel that can start incidents is different: it starts a "Landing Zone" draft when nothing matches (RULES.md FILTER, landing_zone).
- SERIOUS incidents leave the helicopter out.
