# Data Plan

## Context provenance
- `用户可自行上传菜单，菜品菜名，自行上传真实对应菜品的图片` (verbatim build request; all dish names and photos are user-supplied, nothing is seeded or fetched)
- `设计多人空间群组共享查看上传` (verbatim build request; the app is organized around shared spaces/groups that members create and join by invite code)
- `自定义定时提醒功能` (verbatim build request; users create their own meal reminders with custom time, repeat days, and meal label)
- No external context applied beyond the verbatim request.

## Tested sources
No external data sources are used. All core content (spaces, dishes, dish photos, members, votes, reminders, pick history) is created by the user inside the artifact and stored in the artifact's own database and blob storage. Dish photos are uploaded by users as real photos of their own dishes via file upload, stored with `ctx.blobs`, and only the blob key is persisted in `ctx.db`.

Imagery not needed from external sources: every dish image is a user-uploaded real photo of their own dish, per the request. Dishes without a photo render a clean text/emoji-free placeholder state designed into the card layout. No stock photos, no generated food images, and no remote image URLs are used, because a generated or stock photo would misrepresent the user's actual dish.

## Long-term data behavior
- **Refresh policy**: No scheduled refresh. Data changes only when a user creates, edits, or deletes a space, dish, member, vote, reminder, or records a pick. Actions call `ctx.invalidateQueries()` after writes so all open clients refetch.
- **Growth**: Unbounded user-created rows: spaces, dishes per space, members per space, votes, reminders, and pick history. Lists are ordered and capped per query (dishes/reminders/history with sensible limits).
- **Ordering**: Spaces by creation; dishes newest first within a space (with category filter); reminders by time of day; pick history newest first.
- **Time semantics**: Reminder times are local wall-clock `HH:MM` plus a set of repeat weekdays stored as data; the client computes the next occurrence and due state in the viewer's local timezone. Pick history stores creation instants and renders viewer-local.

## Rejected approaches
- **Tried**: Seeding example dishes with stock or generated food photos so the first screen looks full.
  **Why rejected**: The request explicitly says users upload real photos of their own dishes; fake dishes would be presented as the group's menu and violate content integrity. The app starts empty with a guided first-run flow (create a space, add your first dish) instead.
- **Tried**: Real multi-account authentication for group sharing.
  **Why rejected**: The artifact runtime has no per-viewer account identity to key membership to. Sharing is modeled honestly inside the artifact: each space has an invite code, members join a space by entering its code and adding their display name, and every dish/vote records who added it. The UI labels this as in-app group sharing, not account-based access control.
- **Tried**: One cron job per user reminder for push-style delivery.
  **Why rejected**: Reminder times are user-defined at runtime and unbounded; a fixed build-time schedule cannot mirror them. Reminders are stored records with enable/disable, next-occurrence calculation, and an in-app due/upcoming surface. No claim of out-of-app push notification is made.
