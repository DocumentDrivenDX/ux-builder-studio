# Changelog

What changes for people who run or use a studio, newest first.

## Unreleased

Before you upgrade a studio that people sign in to, set `STUDIO_ADMIN_GROUPS`
to a group you are in: its members are always admins.

- **Apps with no record of who owns them are closed.** That is every app made
  before apps were shared, which used to be open to everyone. Nobody can open
  or run them, and their schedules wait, until an admin names their owner:
  under Organisation, Every app, for several at once. The new owner then
  shares them again. On your own, with no sign-in, take each one from the list
  of apps.
- **Admins have to be chosen, once more after an upgrade.** Builders no longer
  count as admins. The people and groups your studio listed as admins keep no
  admin rights until one of them chooses the admins (under Organisation,
  Admins); nobody else may choose. Where the list was never changed it holds
  the builder groups, so builders may choose. If the studio has apps,
  conversations, library items or captures but no `account.json`, which is so wherever nobody made a team
  or changed the admins, only members of `STUDIO_ADMIN_GROUPS` may. In a new
  studio any builder may choose the first admins.
- **A deployed studio no longer reads websites for a brand.** Start from a logo
  file. Reading a website still works on a developer's own machine, where the
  browser must be able to run in its sandbox. `STUDIO_BROWSER` and
  `STUDIO_CHROMIUM_DIR` are gone.
- **People who only use an app see the brand kit version it wears**, and no
  other.
