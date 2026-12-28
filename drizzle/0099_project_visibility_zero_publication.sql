-- Who reads which project, for the synced queries' own access checks (an
-- expand: the previous release neither reads nor writes these columns).
-- Column lists: a project's id and whom it is open to, and who belongs to it;
-- never its name, key or settings, which reach readers through projections.
ALTER PUBLICATION "lictory_zero" ADD TABLE
  "project" ("id", "organization_id", "visibility"),
  "project_member" ("organization_id", "project_id", "user_id"),
  "entity_scope";
