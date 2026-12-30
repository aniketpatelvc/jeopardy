# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **The host (and tinkerer).** One person at a laptop or phone who runs the game: loads a game, opens clues, arms the buzzers, judges responses, handles Daily Doubles and Final Jeopardy, and fixes scores. They also name the categories that AI writes clues for. They are reading the host screen under time pressure while talking, often with a phone or tablet in hand.
- **Contestants.** Friends, family or study-group members playing from their own phones, using the buzzer, wager and Final Jeopardy answer screens.
- **The room.** A shared display (TV, projector or second monitor) running the board view, read from across a room. Optional: a game can run phones-only, with no shared display, for a video call or a room without a screen.

## Product Purpose

A practice simulator for Jeopardy!-style games. The host names categories, AI writes and checks the clues, and the app runs the game live over Socket.IO with a host console, phone buzzers and an audience board. Success is a practice session that feels like the real format (board, clue reveal, buzzing, Daily Doubles, Final Jeopardy) without the host fighting the software.

## Positioning

A self-hosted, no-account practice game that reproduces the structure and timing of the TV format, including fair-buzz arbitration and Final Jeopardy wagers and reveals, for a living-room or classroom audience.

## Operating Context

- The host console, player phones and the audience board are three separate browser views of one live game. In a phones-only room the phones show the board, the clue and the correct response themselves, and the audience board is optional.
- Games come from one page: name categories, write, play. There is no game library or full editor, on purpose.
- The audience board is shown on a distant screen; phones are held in one hand. A player's phone only ever receives the clue that is open, never the clues still to come or where the Daily Doubles are.
- Runs in Docker or on a local network; deployed builds are served by the Node server.

## Capabilities and Constraints

- Preserve all game logic, socket events and workflows; the visual system must not change behavior.
- Do not use Jeopardy! logos, logotypes, audio, imagery or proprietary typefaces. The look is inspired by the broadcast, not a copy of protected assets.
- The active frontend is the React application in `client/src/`.
- Final Jeopardy host flow: wagers, clue and answers, reveal and judge, game over. Intended behavior must not change.

## Brand Commitments

The product is a fan-style practice tool. Its name stays "Patel Jeopardy", as in the app title and README. It carries no official affiliation and uses only original artwork and open-licensed fonts.

## Evidence on Hand

- Public reference pages: https://www.jeopardy.com/play/j6 and https://www.jeopardy.com/jbuzz/behind-scenes/what-season-43-inside-jeopardy (research notes are summarised in `DESIGN.md`).
- This repo carries no screenshots of the real show and none should be fabricated.

## Product Principles

1. The audience board is read from across a room; legibility at distance beats ornament.
2. The host console is a control surface: one obvious next action, large touch targets, nothing that hides game state.
3. Every screen should feel like the same broadcast set: blue field, gold values, hard shadows, restrained motion.
4. Never trade game correctness for visual flourish.

## Accessibility & Inclusion

Text contrast of at least 4.5:1 (3:1 for large display text), visible keyboard focus, touch targets of at least 44px on host and player screens, and respect for `prefers-reduced-motion`. Correct and incorrect states are never signalled by color alone.
