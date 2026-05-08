# Trial Feedback Process

This process solves the launch risk where users face glitches or confusion but do not tell admin later.

## How Users Report

- Every logged-in user has a `Feedback` button in the main header.
- The feedback form captures:
  - Type: glitch, recommendation, training need, data correction, or other.
  - Priority: low, medium, high, or blocker.
  - Short title.
  - Details.
  - Current shop, user, page path, browser URL, and browser user agent.

## How Admin Reviews

- Open `Communications -> Trial Feedback Desk`.
- Review open feedback by priority and status.
- Use statuses consistently:
  - `OPEN`: received but not reviewed.
  - `IN_REVIEW`: being checked.
  - `PLANNED`: accepted for a future version.
  - `RESOLVED`: fixed or explained.
  - `CLOSED`: no further action required.

## First Live Week Routine

1. Review Trial Feedback Desk at opening, mid-day, and closing.
2. Treat `BLOCKER` as same-day attention.
3. Treat repeated `TRAINING` items as staff training gaps, not software bugs.
4. Add accepted fixes to `CHANGELOG.md` under the next version.
5. Deploy fixes only through `RELEASE_PROCESS.md`.

## Admin Rule

If a user reports verbally, admin should still create a feedback row from the app so the issue remains searchable and does not disappear in conversation.
