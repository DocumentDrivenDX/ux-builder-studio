/* The organisation: who runs the studio, its teams, and (for its admins) every
   app with who owns it. Studio roles are separate from the roles inside each
   app: admin runs the organisation, builder makes apps, member uses them.

   On your own there is nothing to set up: you are the admin and a builder,
   your apps and library are yours, and teams appear once the studio has an
   organisation's sign-in. */
import { useEffect, useState } from "react";
import { Card, Dialog, Notice, StatusPill } from "@ux-builder/ui";
import { Cluster, ConfirmDialog, Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import { Button, Select, TextArea, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, type Account, type Team, type TeamRole } from "../api";
import { refreshAccount, useAccount } from "../account";
import { navigate } from "../router";

const ROLE_LABEL: Record<TeamRole, string> = { admin: "Team admin", builder: "Builder", member: "Member" };
const ROLE_ABOUT = "Team admins manage the team; builders change its apps and library (if they are studio builders); members use its apps.";
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);
/* A principal as people read it: user:a@b → a@b, group:x → the x group. */
export const principalLabel = (p: string) => (p === "everyone" ? "Everyone who signs in" : p.startsWith("user:") ? p.slice(5) : p.startsWith("group:") ? `the ${p.slice(6)} group` : p);
/* What a person types (an email or a group name) as a principal. */
const toPrincipal = (s: string) => { const t = s.trim(); return !t ? "" : /^(user|group):/.test(t) || t === "everyone" ? t : t.includes("@") ? `user:${t}` : `group:${t}`; };

/** The organisation (or your own studio): its teams and their members, who its admins are, and who owns each app. */
export function AccountPage() {
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [removing, setRemoving] = useState<Team | null>(null);
  if (!account) return <Page><PageHeader title="Organisation" /></Page>;
  const { organisation: org, me } = account;
  const roles = [me.roles.admin ? "Admin" : null, me.roles.builder ? "Builder" : null].filter(Boolean).join(" and ") || "Member";
  return (
    <Page>
      <Stack gap={5}>
        <PageHeader title={org.solo ? "Your studio" : org.name} description={org.solo
          ? "You're working on your own: every app and library item here is yours, and you run the studio. Teams and other people's roles come with an organisation's sign-in."
          : `Everyone who signs in with ${org.signIn} is in ${org.name}. Admins run it; builders make apps; members use the apps shared with them. Apps and library items belong to a person or a team.`} />
        {error ? <Notice tone="error" title={error} role="alert" /> : null}
        <AccountDamaged account={account} />
        <Card title="You">
          <dl className="studio-brand__facts">
            <dt>Signed in as</dt><dd>{me.name}{me.email ? ` (${me.email})` : ""}</dd>
            <dt>In the studio</dt><dd>{roles}</dd>
            {me.groups.length ? (<><dt>Groups</dt><dd>{me.groups.join(", ")}</dd></>) : null}
            {!org.solo ? (<><dt>Your teams</dt><dd>{account.teams.filter((t) => t.myRole).map((t) => `${t.name} (${ROLE_LABEL[t.myRole!]})`).join(", ") || "None yet"}</dd></>) : null}
          </dl>
        </Card>
        {!org.solo ? (
          <Card title="Teams" actions={me.roles.builder || me.roles.admin ? <Button variant="secondary" onClick={() => setCreating(true)} agent={{ nonAgent: "making a team is the person's own decision" }}>New team</Button> : undefined}>
            <Stack gap={3}>
              <p className="studio-meta">A team's apps and library items belong to the team, not to one person: they stay when someone leaves. {ROLE_ABOUT}</p>
              {account.teams.length ? account.teams.map((t) => (
                <section key={t.id} className="studio-team" aria-labelledby={`team-${t.id}`}>
                  <Cluster gap={2} align="center">
                    <h3 id={`team-${t.id}`}>{t.name}</h3>
                    {t.myRole ? <StatusPill state="neutral">{ROLE_LABEL[t.myRole]}</StatusPill> : null}
                  </Cluster>
                  {t.description ? <p>{t.description}</p> : null}
                  <p className="studio-meta">{t.members.map((m) => `${principalLabel(m.principal)} (${ROLE_LABEL[m.role].toLowerCase()})`).join(", ")}</p>
                  <p className="studio-meta">{t.apps} {t.apps === 1 ? "app" : "apps"} · {t.library} in its library</p>
                  {t.mayManage ? (
                    <Cluster gap={2}>
                      <Button variant="text" onClick={() => setEditing(t)} agent={{ nonAgent: "changing a team is the person's own decision" }}>Change</Button>
                      <Button variant="text" onClick={() => setRemoving(t)} agent={{ nonAgent: "removing a team is the person's own decision" }}>Remove</Button>
                    </Cluster>
                  ) : null}
                </section>
              )) : <p className="studio-meta">No teams yet. A builder makes one, and its apps and library are shared with its members.</p>}
            </Stack>
          </Card>
        ) : null}
        {account.mayChooseAdmins && !org.solo ? <Admins account={account} onError={setError} /> : null}
        {me.roles.admin && !org.solo ? <AllApps account={account} onError={setError} /> : null}
      </Stack>
      <TeamDialog open={creating || !!editing} team={editing} onClose={() => { setCreating(false); setEditing(null); }} />
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name ?? ""}?`}
        objectName={removing?.name ?? ""}
        consequence="Only a team with no apps and nothing in its library can be removed: move them to someone or another team first."
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => { const t = removing; setRemoving(null); if (!t) return; try { await api.removeTeam(t.id); refreshAccount(); } catch (e) { setError(message(e)); } }}
        data-non-agent="removing a team is the person's own decision"
      />
    </Page>
  );
}

/** Said to everyone while the record of admins and teams can't be read: what a team shared is closed to them. */
export function AccountDamaged({ account }: { account: Account | null }) {
  if (!account?.damaged) return null;
  return (
    <Notice tone="error" title="The record of this organisation's admins and teams is damaged or missing">
      Until it is made again nobody is in a team, and only the admins named in the studio's settings (STUDIO_ADMIN_GROUPS) are admins.{account.me.roles.admin ? " Choose the admins under Admins to start the record again, then make the teams again; what is left of the old one is kept in the studio's data folder." : " Ask whoever runs the studio."}
    </Notice>
  );
}

/* Make a team, or change one: its name, description and members with their roles. */
function TeamDialog({ open, team, onClose }: { open: boolean; team: Team | null; onClose(): void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [members, setMembers] = useState<Team["members"]>([]);
  const [who, setWho] = useState("");
  const [role, setRole] = useState<TeamRole>("member");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setName(team?.name ?? ""); setDescription(team?.description ?? ""); setMembers(team?.members ?? []); setWho(""); setRole("member"); setProblem(null); } }, [open, team]);
  const add = () => {
    const p = toPrincipal(who);
    if (!p) return;
    setMembers((m) => [...m.filter((x) => x.principal !== p), { principal: p, role }]);
    setWho("");
  };
  const save = async () => {
    setBusy(true);
    try {
      if (team) await api.changeTeam(team.id, { name: name.trim(), description: description.trim(), members });
      else await api.createTeam({ name: name.trim(), description: description.trim(), members });
      refreshAccount();
      onClose();
    } catch (e) { setProblem(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={team ? `Change ${team.name}` : "New team"}
      description={team ? ROLE_ABOUT : `You'll be its admin. ${ROLE_ABOUT}`}
      data-non-agent="making or changing a team is the person's own decision"
      actions={<Cluster gap={2}><Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} onClick={save} agent={{ nonAgent: "saves the team" }}>{team ? "Save" : "Make the team"}</Button></Cluster>}>
      <Stack gap={4}>
        <TextField label="Name" value={name} onChange={(e: any) => setName(e.target.value)} agent={{ nonAgent: "part of making a team" }} />
        <TextArea label="What it does" rows={2} value={description} onChange={(e: any) => setDescription(e.target.value)} agent={{ nonAgent: "part of making a team" }} />
        {members.length ? (
          <ul className="studio-list">
            {members.map((m) => (
              <li key={m.principal}>
                <Cluster gap={2} align="center">
                  <span>{principalLabel(m.principal)}</span>
                  <Select label="Role" value={m.role} options={(["admin", "builder", "member"] as TeamRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} onChange={(e: any) => setMembers((all) => all.map((x) => (x.principal === m.principal ? { ...x, role: e.target.value as TeamRole } : x)))} agent={{ nonAgent: "part of changing a team's members" }} />
                  <Button variant="text" onClick={() => setMembers((all) => all.filter((x) => x.principal !== m.principal))} agent={{ nonAgent: "part of changing a team's members" }}>Remove</Button>
                </Cluster>
              </li>
            ))}
          </ul>
        ) : null}
        <Cluster gap={2} align="end">
          <TextField label="Add a person or group" hint="An email address, or a group from sign-in" value={who} onChange={(e: any) => setWho(e.target.value)} agent={{ nonAgent: "part of changing a team's members" }} />
          <Select label="As" value={role} options={(["member", "builder", "admin"] as TeamRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} onChange={(e: any) => setRole(e.target.value as TeamRole)} agent={{ nonAgent: "part of changing a team's members" }} />
          <Button variant="secondary" disabled={!who.trim()} onClick={add} agent={{ nonAgent: "part of changing a team's members" }}>Add</Button>
        </Cluster>
        {problem ? <Notice tone="error" title={problem} /> : null}
      </Stack>
    </Dialog>
  );
}

/* Who runs the organisation. */
function Admins({ account, onError }: { account: Account; onError(m: string): void }) {
  const [list, setList] = useState<string[]>(account.admins ?? []);
  const [who, setWho] = useState("");
  useEffect(() => setList(account.admins ?? []), [account]);
  const save = async (next: string[]) => {
    try { const r = await api.setAdmins(next); setList(r.admins); refreshAccount(); } catch (e) { onError(message(e)); }
  };
  return (
    <Card title="Admins">
      <Stack gap={3}>
        <p className="studio-meta">Admins manage every team, the library kept for everyone, and the sharing of any app (to look after one whose owner has left). The studio's own setting may make some groups admins as well.</p>
        {!account.adminsChosen && !account.damaged ? (
          <Notice tone="info" title="No admin has been chosen yet">Anyone who builds may choose the first: the person you add and you become the admins. Until then, apps with no owner, conversations that belong to nobody and the library kept for everyone wait for one.</Notice>
        ) : null}
        <ul className="studio-list">
          {list.map((p) => (
            <li key={p}><Cluster gap={2} align="center"><span>{principalLabel(p)}</span><Button variant="text" disabled={list.length < 2} onClick={() => save(list.filter((x) => x !== p))} agent={{ nonAgent: "changing the admins is the person's own decision" }}>Remove</Button></Cluster></li>
          ))}
        </ul>
        <Cluster gap={2} align="end">
          <TextField label="Add an admin" hint="An email address, or a group from sign-in" value={who} onChange={(e: any) => setWho(e.target.value)} agent={{ nonAgent: "changing the admins is the person's own decision" }} />
          <Button variant="secondary" disabled={!who.trim()} onClick={() => { const p = toPrincipal(who); setWho(""); if (p && !list.includes(p)) save(list.length ? [...list, p] : [...new Set([p, `user:${account.me.email}`])]); }} agent={{ nonAgent: "changing the admins is the person's own decision" }}>Add</Button>
        </Cluster>
      </Stack>
    </Card>
  );
}

/* Every app, who owns it and which team it belongs to: an admin can give one to someone else or another team. */
function AllApps({ account, onError }: { account: Account; onError(m: string): void }) {
  type Row = { id: string; name: string; owner: string | null; team: string | null; teamName: string | null };
  const [apps, setApps] = useState<Row[] | null>(null);
  const [moving, setMoving] = useState<Row | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [owner, setOwner] = useState("");
  const unowned = (apps ?? []).filter((a) => !a.owner);
  const load = () => api.accountApps().then((r) => setApps(r.apps), (e) => onError(message(e)));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="Every app">
      {unowned.length ? (
        <Notice tone="info" title={`${unowned.length === 1 ? "1 app has" : `${unowned.length} apps have`} no owner`}>
          <Stack gap={3}>
            <p>Nobody can open or run them until you say whose they are: they were made before apps had owners, or the record of it is lost. Their new owner shares them again.</p>
            <ul className="studio-list">
              {unowned.map((a) => (
                <li key={a.id}><label><input type="checkbox" checked={picked.includes(a.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, a.id] : p.filter((x) => x !== a.id)))} data-non-agent="naming an app's owner is an admin's own decision" /> {a.name}</label></li>
              ))}
            </ul>
            <Cluster gap={2} align="end">
              <Button variant="text" onClick={() => setPicked(unowned.map((a) => a.id))} agent={{ nonAgent: "naming an app's owner is an admin's own decision" }}>Select all</Button>
              <TextField label="Their owner" hint="An email address" value={owner} onChange={(e: any) => setOwner(e.target.value)} agent={{ nonAgent: "naming an app's owner is an admin's own decision" }} />
              <Button variant="secondary" disabled={!picked.length || !owner.trim()} onClick={() => api.nameOwner(picked, owner.trim()).then(() => { setPicked([]); load(); }, (e) => onError(message(e)))} agent={{ nonAgent: "naming an app's owner is an admin's own decision" }}>Name the owner</Button>
            </Cluster>
          </Stack>
        </Notice>
      ) : null}
      {apps === null ? <p className="studio-meta">Loading…</p> : !apps.length ? <p className="studio-meta">No apps yet.</p> : (
        <table className="studio-table">
          <thead><tr><th scope="col">App</th><th scope="col">Owner</th><th scope="col">Team</th><th scope="col" aria-label="Actions" /></tr></thead>
          <tbody>
            {apps.map((a) => (
              <tr key={a.id}>
                <td><a className="studio-link" data-non-agent="the catalog room's open-app action opens apps" href={`/apps/${encodeURIComponent(a.id)}`} onClick={(e) => { e.preventDefault(); navigate(`/apps/${encodeURIComponent(a.id)}`); }}>{a.name}</a></td>
                <td>{a.owner ?? "None: closed until you name one"}</td>
                <td>{a.teamName ?? "None"}</td>
                <td><Button variant="text" onClick={() => setMoving(a)} agent={{ nonAgent: "giving an app to someone else is an admin's own decision" }}>Change</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <MoveAppDialog app={moving} teams={account.teams} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); load(); }} />
    </Card>
  );
}

function MoveAppDialog({ app, teams, onClose, onSaved }: { app: { id: string; name: string; owner: string | null; team: string | null } | null; teams: Team[]; onClose(): void; onSaved(): void }) {
  const [owner, setOwner] = useState("");
  const [team, setTeam] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (app) { setOwner(app.owner ?? ""); setTeam(app.team ?? ""); setProblem(null); } }, [app]);
  const save = async () => {
    if (!app) return;
    setBusy(true);
    try {
      await api.share(app.id, { ...(owner.trim() && owner.trim() !== app.owner ? { owner: owner.trim() } : {}), team: team || null });
      onSaved();
    } catch (e) { setProblem(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!app} onClose={onClose} title={`Who owns ${app?.name ?? ""}`}
      description="The owner shares the app and decides its releases; a team's builders change it and its members use it."
      data-non-agent="giving an app to someone else is an admin's own decision"
      actions={<Cluster gap={2}><Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} onClick={save} agent={{ nonAgent: "saves who owns the app" }}>Save</Button></Cluster>}>
      <Stack gap={4}>
        <TextField label="Owner" hint="Their email address" value={owner} onChange={(e: any) => setOwner(e.target.value)} agent={{ nonAgent: "part of giving an app to someone else" }} />
        <Select label="Team" value={team} options={[{ value: "", label: "No team" }, ...teams.map((t) => ({ value: t.id, label: t.name }))]} onChange={(e: any) => setTeam(e.target.value)} agent={{ nonAgent: "part of giving an app to another team" }} />
        {problem ? <Notice tone="error" title={problem} /> : null}
      </Stack>
    </Dialog>
  );
}
