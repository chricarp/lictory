-- Saved views, replicated by Zero (an expand: the previous release neither
-- reads nor writes this table). A row is a name and an item list's query
-- string; the `savedViews` query returns only the person's own views and the
-- views shared in their organization, through organization membership.
-- Never add credentials, sessions, tokens or private configuration here.
ALTER PUBLICATION "lictory_zero" ADD TABLE "saved_view";
