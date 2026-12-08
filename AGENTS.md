<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Bank control
- Keep bank analytics in src/lib/bank-analytics.ts with rule tests in src/test; reuse the same profit and grouping logic across the dashboard.
- Persist bank preferences and pause state in bank_controls, accessed through save_bank_preferences; only database triggers may change protection timestamps so reloads and deletions cannot bypass pauses.
- Link followed bets through pick_ids; picks.result is admin-confirmed and database triggers settle singles and parlays, while legacy bets remain manually editable.
