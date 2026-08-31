# PRISM BREAK — Modal × Cognition

A brick breaker built from brand assets: grey Modal prisms are the breakable bricks,
green Modal prisms are the paddle and the indestructible bumpers, and the ball is the
Devin mark, always rotated so the ">" points along its velocity.

## Run

Any static server, e.g.:

```bash
python3 -m http.server 8123
# open http://localhost:8123
```

## Controls

- Mouse / touch or ← → to move the paddle
- Space or click to launch
- P to pause, M to mute

## Physics

- Fixed-timestep-substepped integration (up to 8 substeps per frame) so a fast ball
  can never tunnel through a brick.
- Circle-vs-rect contact resolution with penetration pushout and true reflection about
  the contact normal.
- Spin: tangential contact imparts spin, spin curves the flight path via a Magnus term,
  and spin decays exponentially.
- The paddle acts as a curved face — contact offset steers the exit angle — and paddle
  motion is carried into the ball through contact friction.
- Speed is clamped, and near-flat / near-vertical trajectories are nudged so the ball
  can never fall into an unwinnable loop.

## Difficulty

12 named levels cycling 8 brick patterns: more rows, up to 3-hit armoured bricks
(pip-marked), faster serves, a shrinking paddle, drifting brick rows from level 5, and
green bumpers from level 3. An extra life every third level.
