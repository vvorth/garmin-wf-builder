# Data binding, expressions and formats

A watch face reads live data — the time, the wearer's activity, the weather,
a Garmin complication — through typed sources addressed by dotted path, such
as `activity.steps` or `complication.body_battery`. A `text:` template's
placeholder (`"{activity.steps:d}"`) or a gauge's `value:` binds a source or
an [expression](#expressions) over sources to an element; the placeholder's
format spec controls how the pulled value renders, and `absent:` says what
to do when a nullable source has nothing to report. `wfb sources` and
`wfb complications` are the authoritative, always-current lists of what you
can bind.

![two complication slots, icon overrides and on_hold: auto](../screenshots/slots.png)
*From [`examples/features/slots`](../../examples/features/slots/face.yaml).*

## At a glance

| Key | Where | Values | Default | Meaning |
|---|---|---|---|---|
| `text:` | `text`, a pattern's text part | `"{expr}"` or `"{expr:spec}"`, with literal text around it | — | what to pull or compute, and how to render it: [The `text:` template](text.md#the-text-template) |
| `value:` | `gauge` | a source path or [expression](#expressions) | — | what to pull or compute |
| spec | inside a placeholder, after `:` | Python-style spec or strftime codes | — | [Formats](#formats) |
| `units:` | `text` | `auto` \| `metric` \| `statute` | — (no conversion) | [Units](#units) |
| `absent:` | any nullable binding | `hide` \| `{text: "--"}` \| `{value: <expr>}`; on an icon, `hide` \| `{icon: <name>}` | — (required for a nullable binding; optional on an icon) | [Absence is the normal case](#absence-is-the-normal-case) |
| `time.*` | source namespace | — | — | clock and time-of-day readings, the offset from UTC |
| `date.*` | source namespace | — | — | calendar date, localised weekday/month, the month as a number |
| `activity.*` | source namespace | — | — | steps, calories, distance, floors, and more |
| `weather.*` | source namespace | — | — | condition, temperature, forecast |
| `position.*` | source namespace | — | — | latitude and longitude of the weather observation, needing the Positioning permission |
| `astro.*` | source namespace | — | — | [the sun, the moon and sidereal time](#astronomy), computed on the watch from the date, the clock and the position; `astro.moon_age` has a [moon-phase icon](icons.md#an-icon-that-follows-a-reading) |
| `device.*` | source namespace | — | — | notifications, alarms, do-not-disturb, phone-connected, each with an [icon that follows it](icons.md#an-icon-that-follows-a-reading) |
| `system.*` | source namespace | — | — | battery, charging |
| `complication.*` | source namespace | — | — | [the `complication.*` namespace](#the-complication-namespace-and-the-one-rule-for-reaching-it) |

## Example

```yaml
static:
  left_card: { type: rectangle, corner_radius: 3%r, at: { anchor: center, dx: -50%r, dy: -23%r }, size: { width: 42%r, height: 19%r }, color: color.dark }

elements:
  left_register:
    type: data                       # the wearer picks what it shows
    slot: left_register
    at: { anchor: center, dx: -50%r, dy: -30%r }
    icon: { size: 9%r, position: top, color: color.data }
    absent: {text: "--"}
    on_hold: auto                    # touch and hold opens that complication

  hr_graph:
    type: graph
    series: heart_rate               # `wfb series` lists what can be plotted
    range: {duration: 4h}
    style: area                      # line | area | bars ([graph styles](progress-and-graphs.md))
    size: { width: 52%r, height: 17%r }
    color: color.data
    on_hold: heart_rate
```

![complication slots, icons and heart-rate graph](../screenshots/showcase-registers.png)

- **`static:`** holds things that never change, like the dark cards behind
  each slot. The watch draws them once and copies the result on every update.
- **A `data` element** shows whichever complication the wearer picked for
  its slot ([configuration](configuration.md)), with that complication's icon and reading. When the reading is
  missing, `absent: {text: "--"}` shows that text instead of leaving it blank.
- **`on_hold:`** makes the element a touch-and-hold target that opens a Garmin
  glance. On a slot, `auto` opens the glance for whatever the slot currently
  shows. Elsewhere, name one, such as `heart_rate`; `wfb complications` lists
  the names.
- **A `graph`** plots recent history. Here it is the last four hours of heart
  rate.

## Data binding

Sources are addressed by dotted path and carry a type, a nullability, and any
permission binding it implies.

```yaml
text: "{activity.steps}"
text: "{heart_rate.current}"
text: "{system.battery}%"
text: "{time.clock:%H:%M}"
value: complication.body_battery      # a gauge's reading
```

**`wfb sources` is the authoritative, always-current list** -- run it rather
than trusting a copy pasted into prose, which goes stale the moment the
catalogue grows. For each path it prints the type, whether it is nullable,
any permission it implies, its conventional `on_hold: auto` target (if it has
one), and the SDK page it was taken from:

```
$ wfb sources
activity
  activity.steps                     number   steps today  [nullable, on_hold: auto -> steps]  (Toybox/ActivityMonitor/Info.html)
  ...
complication
  complication.body_battery          number   a Number representing your current body battery  [nullable, needs ComplicationSubscriber, on_hold: auto -> body_battery]  (Toybox/Complications.html)
  ...
heart_rate
  heart_rate.current                 number   current heart rate  [nullable, on_hold: auto -> heart_rate]  (Toybox/Activity/Info.html)
  ...
```

As of this writing the catalogue covers `time.*` (the clock, its hour,
minute and second, and `time.utc_offset`, the local time's offset from UTC
in seconds), `date.*` (including the localised month name and weekday,
`date.weekday` as a number 1–7 and `date.month_number` as a number 1–12),
`device.*` (notification/alarm counts,
do-not-disturb, phone-connected, 24-hour setting; the first four each have
an [icon that follows the reading](icons.md#an-icon-that-follows-a-reading)), `system.*` (battery,
charging), `activity.*` (steps, calories, distance, floors, move bar,
intensity minutes, stress score, respiration rate, time to recovery),
`heart_rate.current`, `pulse_ox.current`, `ambient.*` (altitude, barometric
pressure), `weather.*` (current condition and temperature, feels-like,
today's high/low and chance of precipitation as the current conditions
report them (`weather.high_temperature_today`, `.low_temperature_today`,
`.precipitation_chance_today`), humidity, wind speed, today's forecast
condition, and every day and hour of the forecast
(below) — see [`icon: {for:}`](icons.md#a-dynamic-icon-icon-for) for turning a
condition into a drawn icon, and the [`name` spec](text.md#format-specs-every-option) for its name), `user.*` (running/cycling VO2 max, resting
heart rate, from `Toybox.UserProfile`), and `complication.*` (below).

**The forecast, day by day and hour by hour: `weather.daily_forecast[n]`
and `weather.hourly_forecast[n]`.** Entry `n` of the forecast the watch
last synced, counted from 0: `weather.daily_forecast[0]` is today and
`[1]` tomorrow, `weather.hourly_forecast[0]` the coming hour. Each entry
has fields, read like any other source:

| Path | Type | Reads |
|---|---|---|
| `weather.daily_forecast[n].condition` | number | the day's forecast condition (`Weather.CONDITION_*`: `:name`, `icon: {for:}`) |
| `weather.daily_forecast[n].high_temperature` | float | the day's forecast high, °C (`units: auto` converts) |
| `weather.daily_forecast[n].low_temperature` | float | the day's forecast low, °C |
| `weather.daily_forecast[n].precipitation_chance` | number | the day's chance of precipitation, 0–100 |
| `weather.hourly_forecast[n].condition` | number | the hour's forecast condition |
| `weather.hourly_forecast[n].temperature` | float | the hour's temperature, °C |
| `weather.hourly_forecast[n].precipitation_chance` | number | the hour's chance of precipitation, 0–100 |
| `weather.hourly_forecast[n].humidity` | number | relative humidity, 0–100 |
| `weather.hourly_forecast[n].wind_speed` | float | wind speed, m/s |
| `weather.hourly_forecast[n].wind_bearing` | number | wind bearing, degrees |
| `weather.hourly_forecast[n].cloud_cover` | number | cloud cover, 0–100 (API 5.0) |
| `weather.hourly_forecast[n].dew_point` | float | dew point, °C (API 5.0) |
| `weather.hourly_forecast[n].uv_index` | float | UV index, 0–10 (API 5.0) |

```yaml
text: "{weather.daily_forecast[0].high_temperature:d}°/{weather.daily_forecast[0].low_temperature:d}°"
text: "+3h {weather.hourly_forecast[3].temperature:d}°"
visible: "weather.daily_forecast[1].precipitation_chance > 50"
```

The index is a whole number written in the path, 0–9 for a day and 0–23
for an hour; anything else is an error naming the range. Garmin promises
no length for either forecast, so an entry past the end of what the watch
holds reads as absent and `absent:` applies, like every weather reading.
`weather.condition_today` is shorthand for
`weather.daily_forecast[0].condition`. `weather.high_temperature_today`,
`weather.low_temperature_today` and `weather.precipitation_chance_today`
are not: they are what the current conditions report
(`CurrentConditions.highTemperature`, `.lowTemperature`,
`.precipitationChance`), which need not match the forecast's first day;
for the forecast's, read `weather.daily_forecast[0]`. Tomorrow's
condition is `weather.daily_forecast[1].condition` (`weather.condition_tomorrow`
was removed, and an error names the replacement). A field newer than a
target's API (the API 5.0 ones) fails that target by default, as any
source it lacks does ([what each device does](configuration.md)).
`on_hold: auto` on day 1–3's condition opens the matching
`forecast_weather_<n>day` complication, and on today's high or low the
high/low one. To plot a whole column instead of one entry, use a
[graph](progress-and-graphs.md) over `daily_high_temperature`,
`forecast_temperature` and the rest.

**A path with `[` inside a YAML flow mapping must be quoted**: `icon:
{for: "weather.daily_forecast[1].condition"}`, since an unquoted `[` opens
a list there. Inside a `text:` template's quotes, or written in block style
(`for: weather.daily_forecast[1].condition` on its own line), it needs
nothing.

**The wearer's position: `position.latitude` and `position.longitude`.**
A watch face cannot ask the GPS, but the weather report it already reads
says where its conditions were observed, and that is what these two
sources answer: degrees, north and east positive, as floats
(`"{position.latitude:.4f}"` renders `51.4769`). Binding either adds the
**`Positioning`** permission to the generated `manifest.xml`, because
Garmin returns no location without it. Both are nullable, and absent in
three cases, so an `absent:` policy is required as for any nullable
source: the face lacks the permission (never, since the compiler derives
it), the watch has no weather report yet, or the report carries no
location. On a device without `Toybox.Weather` (`fenix5`, `fenix5x`) they
can never be read, like every `weather.*` source: by default that is a
`source-unsupported` build error naming the device, and under
`unsupported: hide` on the element they read as absent there, with an
`api-gated` warning. The preview uses the Royal Observatory at Greenwich
(51.4769, -0.0005) as its sample; `--sample position.latitude=48.8566`
overrides it. That a sideloaded face holding `Positioning` actually
receives the observation location is UNVERIFIED on a watch: the SDK
documents the field and the permission rule, and the simulator does not
run here.

### Astronomy

The `astro.*` sources are computed on the watch, in the support barrel's
`WfbAstro` module, from three things it already has: the date, the clock
(its UTC offset included) and the position its weather report was observed
at. Nothing is fetched and nothing is cached; like every other source, each
is read fresh every frame.

| Path | Type | Needs | Meaning |
|---|---|---|---|
| `astro.day_of_year` | number 1–366 | the date | day of the year, 1 = 1 January |
| `astro.days_since_j2000` | float, days | date, clock | days since J2000.0 (2000-01-01 12:00 UT) at this instant |
| `astro.moon_age` | float, days 0–29.53 | date, clock | the moon's age as its phase (elongation over the synodic month: 0 new, 14.77 full), the figure a moon-phase display wants (`icon: {for: astro.moon_age}` draws the [phase icon](icons.md#an-icon-that-follows-a-reading)); it can differ from the time elapsed since the last new moon by up to 0.7 days |
| `astro.moon_illumination` | float 0–1 | date, clock | illuminated fraction of the moon's disc |
| `astro.equation_of_time` | float, minutes | the date | apparent minus mean solar time: positive when a sundial runs fast |
| `astro.sun_declination` | float, degrees | the date | the sun's declination |
| `astro.sidereal_time` | float, hours 0–24, nullable | date, clock, position | local mean sidereal time |
| `astro.sun_altitude` | float, degrees, nullable | date, clock, position | the sun's altitude above the horizon now, no refraction |
| `astro.sun_azimuth` | float, degrees 0–360, nullable | date, clock, position | the sun's azimuth now, clockwise from north |
| `astro.sun_noon_altitude` | float, degrees, nullable | date, position | the sun's altitude at today's culmination |

The six that need no position are always there. The four that do are
nullable and **absent until the watch holds a weather report with a
location**, exactly as `position.*` is, so each needs an `absent:` policy;
on a device without `Toybox.Weather` they are a `source-unsupported`
error by default, or read as absent under `unsupported: hide` (an
`api-gated` warning), and binding any of them adds the `Positioning`
permission. A date-only source (`sun_declination`, `equation_of_time`,
`sun_noon_altitude`) is computed for noon UT of the watch's local date, so
it changes once a day; the others follow the clock, converted to UT with
`time.utc_offset`.

The formulas are the low-precision ones an almanac's appendix gives: the
sun's mean longitude and anomaly, the equation of the centre and the mean
obliquity (Meeus) for the declination, right ascension and equation of
time; Greenwich mean sidereal time from the same day count; and a
six-term series for the moon's longitude, whose elongation from the sun
gives the age and the illuminated fraction. Against a reference ephemeris
they hold the declination within 0.01°, the altitude within 0.02°
(refraction left out, which lifts a low sun by up to half a degree), the
azimuth likewise except within about a degree of the zenith, where an
azimuth is ill-defined, the equation of time within 0.1 minute, mean
sidereal time within about a second of apparent, and the moon's phase
within 0.03 days. The watch
computes in double precision and hands back a single-precision float, so
`days_since_j2000` resolves to about a minute and the rest to far better
than their formulas. A small face could not hold more: these are the
figures a sundial, a moon dial or a planisphere complication needs, not an
ephemeris.

```yaml
sun_needle:                  # altitude 0 points left, 90 points up
  type: gauge
  style: needle
  value: astro.sun_altitude
  max: 90
  at: { anchor: center, dx: 10%, dy: 34% }
  start_angle: 270deg
  sweep: 90deg
  color: color.sun
  absent: hide
  needle:
    blade: { type: line, at: { dy: 0 }, to: { dy: -22%r }, thickness: 2px }
moon:
  type: text
  text: "{astro.moon_illumination * 100:.0f}% lit, day {astro.moon_age:.0f}"
```

`wfb preview` derives every `astro.*` reading from the frame it draws:
the sample moment (10:09:42 at UTC+2 on 3 September 2026, at Greenwich)
gives an altitude of 25.7° and a moon 21.1 days old; `--date`, `--time`
and `--sample time.utc_offset=…`/`position.latitude=…` move it, and
`--sample astro.moon_age=3` still overrides the derived value. That the
watch's own double-precision trigonometry agrees with the host's to the
last digit is UNVERIFIED on a watch, like the position itself; a
difference would be far below the float the reading is rounded to.
[`examples/features/astro/face.yaml`](../../examples/features/astro/face.yaml)
draws all ten readings and the needle above.

### The `complication.*` namespace, and the one rule for reaching it

**`complication.<type>` is *always* read through `Toybox.Complications`; every
other catalogue path is *always* a direct API read.** No exceptions, no
overlap. All 42 real `COMPLICATION_TYPE_*` values are exposed
(`COMPLICATION_TYPE_INVALID` is not a real value and is excluded), generated
from one table, `ts/src/complications.ts`'s `TYPES` — transcribed verbatim from
`Toybox/Complications.html`'s own Type table, not hand-copied, so it cannot
silently drift from what the platform actually offers. `wfb complications`
prints all 42, the Monkey C constant each compiles to, and the API level it
was introduced at.

**A `config: slots:` slot is a third thing, distinct from both rules above --
it is not a `catalog.CATALOG` path at all.** Which type it reads is not fixed
at build time (the wearer picks it on-device), so there is no fixed source
for the expression compiler to bind; `type: data` pulls through
`WfbComplications.valueOf` directly instead, the same underlying mechanism a
`complication.<type>` binding uses, reached a different way. See
[Configuration → The Data axis](configuration.md#the-data-axis).

```yaml
body_battery_reading:
  type: text
  text: "{complication.body_battery:d}"
  font: FONT_SMALL
  absent: {text: "--"}
```

A `complication.*` binding compiles to a plain pull, exactly like any other
source — `WfbComplications.valueOf(new Complications.Id(Complications.
COMPLICATION_TYPE_BODY_BATTERY))` — cast to the source's own type
(`Complications.Complication.value` is a union of `String or Number or Float
or Long or Double or Null`, so the cast is required, not decorative). A
whole-number type is read through `WfbComplications.count` instead, which
hands the expression the count itself: a device may report a large count
already scaled to thousands (steps 12,569 as `12.569` with the unit `K`,
seen in the simulator), and that is multiplied back, so
`{complication.steps / 1000.0:.1f}k` reads `12.6k` just as it would on
`activity.steps`. Binding one adds the `ComplicationSubscriber` permission. `minApiLevel` itself never
moves for this (`manifest.xml` is one file shared by every target device, so
a per-feature bump would lock out any target that never touches the
feature -- see [What each device does with it](configuration.md#what-each-device-does-with-it)); a target device that
lacks `Toybox.Complications` fails the build by default
([`source-unsupported`](configuration.md#lint), which `wfb export
--all-devices` turns into leaving that device out); under `unsupported:
hide` on the element it builds instead, the read guarded at runtime, absent
there, and warned about (`api-gated`).
`ts/src/emit/monkeyc/view.ts` also emits one
`WfbComplications.subscribe(...)` per bound type in `onLayout`, whose whole
job is `WatchUi.requestUpdate()` on change — this is *not* a cache (see "How
data is read", below), it exists only so a value that changes after the first
draw is not stuck stale forever.

**Prefer a direct-read source over its complication counterpart whenever both
exist.** `heart_rate.current`, `activity.steps`, `weather.condition` and
around twenty others are also reachable via `complication.*`
(`complication.heart_rate`, `complication.steps`, `complication.
current_weather`, ...), but the direct path is strictly cheaper: no
`ComplicationSubscriber` permission and no subscription (`minApiLevel` is not
a difference between the two routes any more -- neither ever moves it; see
[What each device does with it](configuration.md#what-each-device-does-with-it)). The complication route exists
**only** for values with no
other way in — most usefully `complication.body_battery`
(`Toybox.SensorHistory` is the only other route to Body Battery, and it is a
permission **watch faces are not allowed to declare at all** —
`Core_Topics/Manifest_and_Permissions.html`'s table has a blank Watch Face
column for it), plus `complication.solar_input`, `complication.sunrise`/
`sunset`, `complication.training_status`, `complication.
weekly_run_distance`/`weekly_bike_distance`, `complication.sleep_score` and
`complication.calendar_events`. Binding one of these through a
direct-looking path (`body_battery.current`, `weather.sunrise`, and so on)
raises **`source-renamed`**, naming the `complication.*` replacement.

A device can decline to support a given complication type outright — most
relevantly here, `complication.sleep_score` needs ConnectIQ 6.0.2, above
`fr955`'s own 5.2.0 ceiling (its `compiler.json`), so it will never update
there. `runtime-lib/WfbComplications.mc`'s `subscribe()` absorbs this the
same way every other nullable source is absorbed: `valueOf` just returns
`null` on a device that does not support the type, rather than the
subscription throwing. A design that binds `complication.sleep_score` will
show nothing at all on `fr955` specifically — worth knowing before relying on
it there. This is a **per-device gap that is not itself checked** — see
`docs/limitations.md` §3, "device gating for a source is not enforced".

*Redundant with a direct source and deliberately not added as its own
entry*: a complication duplicating a field already bound directly
(`COMPLICATION_TYPE_STEPS`, `_CALORIES`, `_HEART_RATE`, `_ALTITUDE`,
`_VO2MAX_RUN`, `_VO2MAX_BIKE`, `_RECOVERY_TIME`, `_STRESS`,
`_CURRENT_WEATHER`, `_CURRENT_TEMPERATURE`, and more) is still present as
`complication.*` — the catalogue is complete, all 42 types — but a design
should reach for the cheaper direct path first; `wfb sources`' `on_hold:
auto -> ...` annotation on the direct source is the same hint applied to
launch resolution.

**One thing genuinely still isn't bindable, through either route**: a
running-only *total* distance (as opposed to weekly).
`COMPLICATION_TYPE_WEEKLY_RUN_DISTANCE` is a *weekly* total, not all-time, and
there is no other platform field for it short of aggregating
`UserProfile.getUserActivityHistory()` by hand, which is real computation
ADR 0005 deliberately keeps out of the expression language.
`activity.distance` (today's ambient distance, every activity type) remains
the nearest thing actually bindable.

See `docs/limitations.md` §2 for what is still missing from the catalogue.

### How data is read

**Every binding is a plain read, every frame, unconditionally. Nothing is
cached inside the generated face.** The SDK documents its own calls as
already cached on *its* side -- `Toybox/Weather.html` describes
`getCurrentConditions()` as "get the **most recently cached** weather
conditions", not "fetch weather conditions" -- so a second cache inside the
128 KB watch-face budget would buy nothing but code and memory.
`ts/src/emit/monkeyc/readplan.ts`'s `ReadPlan` hoists one read per distinct
reader per frame (two elements sharing `weather.getDailyForecast()` share
one call, not one each), and makes it where the frame needs it: what shared
content draws with at the top of the frame, and what only one layout's
elements draw with inside that layout's block, so a frame showing another
layout never reads it. That is the entire optimisation -- no staleness
check, no field, no TTL.

**Consequence: any source, including `weather.*` and `complication.*`, may
be bound from a `sleep_update: true` element (or an AMOLED sleep frame's `aod:`
`visible:`).** This does **not** make
reading them free in `onPartialUpdate` -- exceeding that handler's power
budget calls `onPowerBudgetExceeded` and disables partial updates
**permanently, for the rest of the app's lifecycle**. The suppressible
`partial-update-budget` lint is the only thing standing between an author and
an expensive every-second read, and a `weather.*` or `complication.*` binding
there is exactly the case its own warning names as the one to check first.
If your design uses `sleep_update: true`, read [Power modes](modes-and-interaction.md#sleep-updates) and treat
that warning as load-bearing, not optional.

If a value you want is missing, check the underlying Garmin API page:
`Toybox/ActivityMonitor/Info.html`, `Toybox/System/Stats.html`,
`Toybox/System/DeviceSettings.html`, `Toybox/Activity/Info.html`,
`Toybox/Weather/*.html`, `Toybox/UserProfile/Profile.html` and
`Toybox/Complications.html` are where the current catalogue draws from, and
each has more fields than are exposed today -- adding one is a
`ts/src/catalog.ts` entry (path, type, nullability, permission, the SDK field it
reads), not a schema change. Before adding one, check the field's own
"Supported Devices" list in the SDK doc against the three targets by name --
several fields on these pages are gated per device even though the class
itself is universal (`ambientPressure`, `vo2maxRunning` and others all needed
this check; `altitude` and `restingHeartRate` turned out not to).

**The compiler derives `manifest.xml` permissions from the bindings.** A missing
permission does not fail loudly on a Garmin device: the API returns null and the
element simply never appears, with no diagnostic. Deriving the permission set
makes that failure structurally impossible.

### Absence is the normal case

Every `ActivityMonitor.Info` field is typed `... or Null`, and sensors are
missing entirely on some devices. So **`absent:` is required** for a
nullable binding rather than defaulting silently:

| `absent:` | Effect |
|---|---|
| `hide` | the element is not drawn (a gauge still draws its track) |
| `{text: "--"}` | that text is drawn instead |
| `{value: <expr>}` | another expression supplies the value, rendered through the same spec; it must not itself be nullable |
| `{icon: <name>}` | an icon that follows data (`icon: {for:}`, `slot:`) draws that glyph instead; an icon takes this or `hide`, never text or a value ([Icons](icons.md#absent-on-an-icon)) |

**`absent:` covers every nullable binding on the element, not just the
reading.** A nullable `color:`, `track_color:` or `max:` needs it too — a
conditional colour reading `heart_rate.current` makes the whole element depend on
that sensor. A nullable non-value binding always *hides* the element when it is
absent, whatever `absent:` says, because a colour has no placeholder. If that
makes a declared substitute text or value impossible to reach — every nullable
source behind the reading is also read by the colour — the compiler says so rather
than letting the substitute sit there as dead text.

**`absent:` is about the value, `visible:` is about existence.** A nullable
source read by `visible:` needs no policy and cannot take one: absence there
means hidden, full stop. The two compose independently — an element can be
visible while its value is absent. The one interaction is reported rather than
merged: a substitute text whose nullable sources are *all* also read by
`visible:` can never be drawn, and the compiler says so, exactly as it does for
a nullable `color:`. See [`visible:`](elements.md#visible--draw-this-only-sometimes).

**On a `gauge`, `absent: {value:}` supplies the fill fraction (0.0–1.0), not the
reading.** This is the one place it means something different from `text`,
and it is forced: either `value:` or `max:` can be the absent reading, so the
resulting proportion is the only well-defined thing to substitute. A constant
outside 0.0–1.0 is a build error; a computed one is clamped on device. For "half
full" write `0.5`, not the reading you would have shown. A gauge takes no
substitute text, and **`absent: hide` on a gauge keeps its track**: only
what the value places (the fill, the lit cells, the pointer, a needle) is
left out ([Gauges and graphs](progress-and-graphs.md#an-absent-reading-keeps-the-track)).

### Expressions

Compiled to Monkey C. Nothing interprets them on the watch.

```yaml
color: "heart_rate.current > 150 ? color.hot : color.text"
text: "{percent(activity.steps, activity.step_goal):d}%"
```

Literals; references to sources and colours; `+ - * / %`; comparisons;
`and` / `or` / `not`; `cond ? a : b`; and exactly nine functions — `min`, `max`,
`clamp`, `round`, `floor`, `abs`, `percent` over numbers, and `upper`, `lower`
over text.

They compute what the watch computes, because the build folds constants
and the preview draws values with the same rules:

- `round` rounds `.5` up (`round(72.5)` is 73), like `Math.round`.
- `percent(value, goal)` is clamped to 0–100, and a goal of 0 or less gives
  0, not an absent value.
- `clamp(value, lo, hi)` checks `lo` first, then `hi`.
- `upper(text)` and `lower(text)` are Monkey C's `String.toUpper()` and
  `toLower()`, and take a string only: `"{upper(date.day_of_week)}"` draws
  `WED` in the watch's own language. A number or a date is an error (a
  date is formatted, not cased: case `date.day_of_week` or `date.month`).
  A literal is cased at build time, and so is each literal of a `?:`
  inside one; the preview changes ASCII letters only, the one mapping the
  SDK documents.
- `%` takes two whole numbers, and its sign follows the left side:
  `-7 % 3` is -1. A Float on either side is an error, because Monkey C has
  no Float remainder; wrap it in `floor()` or `round()`.
- `/` and `%` by a reading that is 0 give 0, not a crash and not an absent
  value: `100 / heart_rate.current` is 0 while the reading is 0. A divisor
  that is always 0 (`steps % 0`, `x / (3 - 3)`) is an error.
- A whole number is 32-bit, as on the watch: from -2147483648 to
  2147483647. A constant past that (`2000000000 + 2000000000`) is an
  error; write one side with a decimal point to work in Float. A reading
  that overflows at run time wraps round, on the watch and in the preview.

### Rules

A value that depends on live data is written as one `?:` expression, or
as the same choice laid out in rows: a **rule list**, `when:` rules tried
in order and one `else:` for the rest. The two spellings are one thing to
the compiler:

```yaml
# as an expression ...
color: "heart_rate.current > 150 ? color.hot : system.charging ? color.dim : color.text"

# ... and as rules
color:
  - when: heart_rate.current > 150
    value: color.hot
  - when: system.charging
    value: color.dim
  - else: color.text
```

A rule list is read as the conditional chain
`when1 ? value1 : when2 ? value2 : else` (`?:` groups to the right, so
the chain needs no parentheses; a piece that is itself a `?:` is
parenthesised), so it generates exactly the Monkey C that expression
does, and it is accepted wherever an
expression is: `color:`, `track_color:`, `outline.color`, `icon.color`,
`visible:` (its values `true`/`false`, or boolean expressions), a gauge's
`value:` and `max:`, a graph's `min:`/`max:`, `absent: {value:}`, and the
same keys inside `aod:`, `overrides:` and a pattern's parts. The shape is
checked: at least one `when:` rule, then exactly one `else:`, last, each
mistake reported at the rule concerned. Every `when:` is a boolean
expression and every `value:` is what the key takes, so a `when:` that is
a number, or an unknown `color.<name>` in a value, is reported on that
rule's own line. A colour value is a `color.<name>`: the expression
language has no `#RRGGBB` literal, so a literal colour in a rule is an
error naming the palette entry to add. A ternary whose branches are
themselves expressions (`steps > 0 ? steps / 1000.0 : 0`) is written as a
rule list just the same, the expression in `value:`; nothing stops the
string form either way.

A `?:` whose branches are string literals is a string, and a `text:`
placeholder may show one: `"{(date.weekday == 1 ? 'SUN' : 'MON')}"` draws
whichever literal the condition picks. Every literal the chain can pick is
known at build time, so a baked font gets exactly their characters (every
branch's, not only the one the preview's sample shows) and the text's box
is as wide as the widest of them in that font. A branch that is a string
source instead (`date.month`, `date.day_of_week`, a string complication)
is text only the watch knows: the font then gets every letter, digit and
the space beside the literals. The box measures `date.day_of_week` and
`date.month` as `Wed` and `Sep`, the English names `%a` and `%b` measure,
and any other such string (a complication's) as five digits.
Inside `upper()` or `lower()` the literals and those names are cased
first, and a string only the watch knows needs only the capitals (or small
letters), digits and the space: `"{upper(date.month)}"` bakes 37
characters, not 63, and measures as `SEP`. A
system font draws whatever string it is handed, so the `FONT_NUMBER_*`
faces, which hold digits only, are no place for one.

One name is bound in one place: **`copy`**, the index of the copy being
drawn, in a `type: pattern`'s colours *and* its parts' `visible:`
(see [`pattern`](patterns.md#pattern)) -- both compile to the same
generated loop index, so it is one binding, not two. Anywhere else it is an
error saying so, including the *element-level* `visible:` on a pattern
itself: that gates the whole element, compiled before the pattern's `copy`
binding even opens, so it sees no more `copy` than a `rectangle`'s `visible:`
does.

No loops, no user-defined functions, no assignment, no state. Anything beyond
this is a signal to use the escape hatch (ADR 0007), not to grow the language —
growing it is how these formats become unmaintainable.

Constant subexpressions fold at build time; only genuinely dynamic terms survive
into the generated code. Swatch references stay *named* in the output, because
inlining the hex would throw away the point of having a palette.

## Formats

The spec after a placeholder's `:` follows Python's, familiar and unambiguous.

Every spec and code, each with what it draws, is one table per kind of reading in
[Text: format specs](text.md#format-specs-every-option).

| `text:` | Renders |
|---|---|
| `"{activity.steps}"` | the value's own `toString()` |
| `"{activity.steps:d}"`, `"{time.hour:02d}"` | an integer, optionally zero-padded (`5d` pads with spaces) |
| `"{weather.temperature:.1f}"` | a float with that many decimals, rounded; a bare `f` is one decimal |
| `"{weather.temperature:06.2f}"` | width and decimals together, zero-padded |
| `"{date.day_of_week:s}"` | the value's own `toString()`, as no spec |
| `"{activity.steps:d} steps"` | literal text around the placeholder |
| `"{weather.condition:name}"`, `"{weather.condition:short}"` | a weather condition's name, `Mostly clear` or `Mo clr` ([text.md](text.md#format-specs-every-option)) |

A numeric spec is `[0][width][.precision]` followed by `d`, `f` or `s`. `d`
truncates a Float toward zero. A sign (`+d`), a thousands separator (`,d`),
hex (`x`) and alignment (`<`, `^`) are not supported, and any other spec
(`"{activity.steps:zz}"`) is an error naming the ones that work. Strftime codes go after the `:` too, as in
`"{time.clock:%H:%M}"`.

Date values (`date.today`) use their own codes — separate from the time codes
below, because `%M` means minute and `%m` means month, and silently rendering one
where the other belongs is exactly the confusion the split prevents:

| Code | Renders |
|---|---|
| `%a` | abbreviated weekday, e.g. `Thu` |
| `%b` | abbreviated month, e.g. `Sep` |
| `%e` / `%d` | day of the month, unpadded / zero-padded |
| `%m` | month number, zero-padded |
| `%Y` / `%y` | four- / two-digit year |

`text: "{date.today:%a %e %b}"` renders `Thu 3 Sep`. The weekday and month come back from
the firmware already localised, so a custom font bound to a date is subsetted
with the whole alphabet rather than with the glyphs of one particular day.
The month `%m` prints is also a source of its own, `date.month_number`
(1 = January .. 12 = December), for a value (`"{date.month_number:d}"`) or
an expression (`date.month_number > 6 ? color.autumn : color.spring`); the
day of the week is `date.weekday` (1 = Sunday .. 7 = Saturday) the same way.

Time values use strftime codes, plus one addition:

| Code | Meaning |
|---|---|
| `%H` | hour, 24-hour, zero-padded |
| `%I` / `%l` | hour, 12-hour, padded / unpadded |
| **`%h`** | **the hour the user asked to see** — follows `DeviceSettings.is24Hour` |
| `%M`, `%S` | minute, second |
| `%p` | AM / PM |

`%h` exists because hand-written faces get the 12/24-hour setting wrong
constantly. A builder should get it right once.

Text around the placeholder is kept for a clock or date value too, and a
spec may hold literal text between its codes: `"at {time.clock:%H:%M} UTC"`
renders `at 10:09 UTC`, and `"{date.today:%a, %e %b}"` renders `Wed, 3 Sep`.

**Another time zone.** `time.utc_offset` is the local time's offset from
UTC in seconds, positive east of Greenwich, exactly as the watch reports it
in `ClockTime.timeZoneOffset`. Whether that figure includes daylight-saving
time when it is in force is not stated by the SDK and is UNVERIFIED on a
watch: `time.utc_offset` is whatever `timeZoneOffset` holds, no more.
Turned into seconds since midnight and formatted as a time of day (the
[next section](#durations-and-times-of-day)), it gives UTC:

```yaml
utc:
  type: text
  text: "UTC {((time.hour * 3600 + time.minute * 60 - time.utc_offset) % 86400 + 86400) % 86400:%H:%M}"
```

renders `UTC 08:09` at the sample 10:09 and offset 7200 (`wfb preview
--sample time.utc_offset=3600` moves it to `09:09`). A second zone at an
offset of `O` seconds east of UTC is the same expression with `+ O` before
the first `%`: `+ 19800` for India, `- 18000` for New York in winter. The
`+ 86400` keeps the remainder positive, since `%` on the watch takes the
dividend's sign ([Expressions](#expressions)).

### Durations and times of day

The same codes on a **Number or Float** read the value as a number of
**seconds**: a duration (a race predictor, recovery time, a pace) or a time
of day (`complication.sunrise`/`sunset`, seconds since local midnight).

```yaml
sunrise:
  type: text
  text: "{complication.sunrise:%h:%M}" # "06:42", or "6:42" on a 12-hour watch
  absent: hide
marathon:
  type: text
  text: "{complication.race_predictor_marathon:%-H:%M:%S}" # "3:45:12"
  absent: hide
```

| Code | Meaning |
|---|---|
| `%H`, `%M`, `%S` | hours, minutes, seconds, zero-padded |
| `%-H`, `%-M`, `%-S` | the same, unpadded |
| `%h`, `%I`, `%l`, `%p` | the **time of day**, as for a clock value (`%h` follows `is24Hour`) |
| `%%` | a literal `%` |

- **The largest unit in the spec carries the whole total**, and every
  smaller one wraps at the next unit up. `%M:%S` on 3900 s is `65:00`,
  `%H:%M:%S` on the same value is `01:05:00`, and `%-H:%M` on a
  37-hour recovery is `37:15`.
- **`%h`/`%I`/`%l`/`%p` wrap at 24 hours** and never carry a sign. A spec
  without them is a duration: a negative value shows its magnitude after a
  `-` (`-1:15`).
- **A Float truncates toward zero** first, as `d` does everywhere, so
  272.7 s is `4:32`.
- **A bare source stated in minutes, hours or days is read as seconds for
  you.** `complication.recovery_time` (minutes), `activity.time_to_recovery`
  (hours) and `system.battery_in_days` take a duration spec as written. An
  expression is read as seconds as written, since it no longer states a
  unit: `complication.recovery_time * 60` is the same value as the bare
  source.
- Text around the placeholder and `{unit}` work as for a number:
  `"{complication.race_pace_predictor_5k:%-M:%S}{unit}"` is `4:30/km` (a
  pace, [below](#units)).
- A pattern's own `type: text` part takes a duration spec, but not `%h`:
  its strings are fixed at build time, so there is no 12/24-hour setting to
  follow. Use `%H`, or `%l %p`.

The compiler also derives the **widest plausible rendering** of every binding
from its spec and the source's documented range — that is what makes "does this
label overflow its slot?" a static check, and what decides a font's glyph set.

## Units

Every source arrives in one fixed unit, whatever the wearer set on the
watch: `activity.distance` in centimetres, `weather.temperature` in °C,
`weather.wind_speed` in m/s, `ambient.altitude` in metres. `units:` on a
`text` element converts it to the wearer's own choice, and `{unit}` in
the `text:` template prints the matching label:

```yaml
distance:
  type: text
  text: "{activity.distance:.1f} {unit}" # "6.3 km" or "3.9 mi"
  units: auto                    # the watch's own distance setting, read each frame
  absent: {text: "--"}
```

| `units:` | Means |
|---|---|
| `auto` | follow the watch's `DeviceSettings` at runtime |
| `metric` | always metric; no setting is read |
| `statute` | always statute; no setting is read |

| Quantity | Sources | Metric | Statute | Follows |
|---|---|---|---|---|
| distance | `activity.distance`, `complication.weekly_run_distance`, `complication.weekly_bike_distance` | km | mi | `distanceUnits` |
| elevation | `ambient.altitude`, `complication.altitude` | m | ft | `elevationUnits` |
| temperature | `weather.temperature`, `weather.feels_like_temperature`, `weather.high_temperature_today`, `weather.low_temperature_today`, `complication.current_temperature` | °C | °F | `temperatureUnits` |
| speed | `weather.wind_speed` | km/h | mph | `distanceUnits` |
| pace | `complication.race_pace_predictor_5k`, `_10k`, `_half_marathon`, `_marathon` | s/km (`/km`) | s/mi (`/mi`) | `paceUnits` |

The converted value is a Float, so `.1f` or `d` (which truncates,
as everywhere) chooses the precision. A pace is **seconds** per km or mile,
for a [duration format](#durations-and-times-of-day):
`"{complication.race_pace_predictor_5k:%-M:%S}{unit}"` shows `4:30/km`. A speed of 0 would divide by
zero, so it reads as 0 seconds (`0:00/km`) instead. The placeholder must be **exactly one** of
the sources above: the conversion needs the unit the value is in, which an
expression over it no longer states. Anything else is a build error naming
the sources that convert, and so is `{unit}` on an element without
`units:`. Without `units:` a value is shown in its source's own unit, as
before.

`units:` is compiled, not interpreted: the value becomes an ordinary
expression over the source and one setting, so `activity.distance` with
`units: auto` generates `(settings.distanceUnits == 1 ? d * 6.21e-06 : d *
1e-05)`, null guards and all. The settings are also sources of their own —
`device.distance_units`, `device.elevation_units`,
`device.temperature_units`, `device.pace_units`, each `0` for metric and
`1` for statute — for a design that labels something itself.

`wfb preview` renders the metric settings; `--units statute` renders the
other.

## See also

- [`examples/features/slots/face.yaml`](../../examples/features/slots/face.yaml) — two complication slots, per-choice icon overrides, `on_hold: auto`.
- [`examples/features/graph/face.yaml`](../../examples/features/graph/face.yaml) — graph styles and series.
- [`examples/features/units/face.yaml`](../../examples/features/units/face.yaml) — `units:` on distance, temperature, wind and altitude.
- [`examples/features/astro/face.yaml`](../../examples/features/astro/face.yaml) — every `astro.*` and `position.*` reading, and a sun-altitude needle.
- [Configuration → The Data axis](configuration.md#the-data-axis) — declaring the `config: slots:` a `data` element draws.
- [Gauges and graphs](progress-and-graphs.md) — the `graph`/`gauge` element reference.
