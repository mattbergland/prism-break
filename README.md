# PRISM BREAK — Modal × Cognition

A brick breaker built from brand assets: grey Modal prisms are the breakable bricks,
green Modal prisms are the paddle and the indestructible bumpers, and the ball is the
Devin mark, always rotated so the ">" points along its velocity.

Every level opens with the bricks flying in as upright prisms that assemble into the
Modal mark — two chevrons, alternating mirrored prism faces — before pivoting flat into
the playfield grid. The paddle joins the same move: one upright prism that lies down and
spreads into the bar.

## Run

Any static server, e.g.:

```bash
python3 -m http.server 8123
# open http://localhost:8123
```

## Controls

- Mouse / touch or ← → to move the paddle
- Space or click to launch (and to skip a level intro)
- P to pause, M to mute

## Power-ups

Broken bricks sometimes drop a Cognition-icon chip; catch it with the paddle.

| Chip | Effect |
| --- | --- |
| WIDE | paddle 1.42× wider, 16s |
| MULTI | splits into two extra balls (5 max) |
| SLOW | everything in flight drops to 70% speed, 11s |
| GRIP | the paddle catches the ball; Space re-launches, 13s |
| +LIFE | one extra life |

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
