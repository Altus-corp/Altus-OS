"use client";

import { Avatar as SharedAvatar } from "@/components/ui/avatar";
import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { formatDate } from "@/lib/format";
import {
  ChevronLeft,
  Pencil,
  Copy,
  MoreHorizontal,
  CheckCircle2,
  Building2,
  Calendar,
  ChevronDown,
  Loader2,
  Flag,
  Layers,
  Tag as TagIcon,
  Clock3,
  Timer,
  Archive,
  Trash2,
  MessageSquare,
  Paperclip,
  History as HistoryIcon,
  ListChecks,
  Link2,
} from "lucide-react";
import { fireToast } from "@/lib/toast";
import type { TaskDetail as TaskDetailModel } from "@/lib/queries/tasks";
import type { AuditFeedRow } from "@/lib/queries/audit";
import type { ChecklistItemView, AttachmentView } from "@/lib/queries/task-detail-extras";
import type { TaskInsight } from "@/lib/tasks/insight";
import { progressFromStatus, formatEstimate } from "@/lib/tasks/insight";
import { formatMinutesLabel } from "@/lib/tasks/time/types";
import {
  DOER_TASK_STATUSES,
  PRIORITY_LABELS,
  type TaskStatus,
} from "@/db/enums";
import { setTaskStatus, archiveTask, deleteTask } from "@/app/(app)/tasks/actions";
import { duplicateTask } from "@/app/(app)/tasks/duplicate-action";
import { setTaskEstimatedMinutes } from "@/app/(app)/tasks/estimate-action";
import { markDoneAction } from "@/app/(app)/tasks/time-actions";
import { AuditFeed } from "@/components/tasks/audit-feed";
import { CommentInput } from "@/components/tasks/comment-input";
import { TaskEditForm } from "@/components/tasks/task-edit-form";
import { TaskTimePanel, type TaskTimePanelData } from "@/components/tasks/time/task-time-panel";
import { TaskChecklist } from "@/components/tasks/detail/task-checklist";
import { TaskHeroBand } from "@/components/tasks/detail/task-hero-band";
import { TaskAttachments } from "@/components/tasks/detail/task-attachments";
import { TaskTimelineRail, TimeSpentCard, AIInsightsCard } from "@/components/tasks/detail/detail-rail";

type Me = { id: string; name: string; avatarUrl: string | null; department: string | null; isAdmin: boolean };

interface Props {
  task: TaskDetailModel;
  me: Me;
  canEdit: boolean;
  canManageContent: boolean;
  events: AuditFeedRow[];
  clients: string[];
  subjects: string[];
  projectNodes?: { id: string; label: string }[];
  statusLabels: Record<TaskStatus, string>;
  timePanel: TaskTimePanelData | null;
  checklist: ChecklistItemView[];
  attachments: AttachmentView[];
  insight: TaskInsight;
}

const PRIORITY_TONE: Record<string, { bg: string; fg: string }> = {
  imp_urgent: { bg: "color-mix(in srgb, #e10600 12%, white)", fg: "#a80400" },
  imp_not_urgent: { bg: "#fef3c7", fg: "#b45309" },
  not_imp_urgent: { bg: "#dbeafe", fg: "#1d4ed8" },
  not_imp_not_urgent: { bg: "var(--color-surface-soft)", fg: "var(--color-ink-muted)" },
};

type Tab = "overview" | "comments" | "attachments" | "history" | "timelog" | "related";

function Avatar({ name, url, size = 28 }: { name: string | null; url?: string | null; size?: number }) {
  // Shared <Avatar>: the local version returned a bare <img> with no onError,
  // so a dead URL showed the broken-image glyph instead of falling through to
  // the initials branch right below it.
  return <SharedAvatar name={name} avatarUrl={url} size={size} />;
}

export function TaskDetailRedesign(props: Props) {
  const { task, me, canEdit, canManageContent, events, clients, subjects, projectNodes, statusLabels, timePanel, checklist, attachments, insight } = props;
  const router = useRouter();
  const [tab, setTab] = React.useState<Tab>("overview");
  const [editing, setEditing] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [statusOpen, setStatusOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  const expectedUpdatedAt = task.updatedAt instanceof Date ? task.updatedAt.toISOString() : String(task.updatedAt);
  const locked = task.approvalStatus === "approved";
  const progress = progressFromStatus(task.status, task.approvalStatus);
  // The SAME six doer statuses the row chip and the bulk Status dropdown offer.
  // This drawer opens inline on /tasks (?task=<id>), so an admin could
  // previously see the row chip offering six options and this pill — on the very
  // same screen, for the very same task — offering nine. The manager's rulings
  // (hold / approve / decline / cancel) live in the bulk "Mark Status" control
  // and, per-task, in this drawer's Edit form, which carries approvalStatus.
  const statusList: readonly TaskStatus[] = DOER_TASK_STATUSES;

  function run(fn: () => Promise<{ ok?: boolean; error?: string; message?: string } | void>, after?: () => void) {
    start(async () => {
      const res = await fn();
      if (res && "ok" in res && res.ok === false) fireToast({ message: res.message ?? res.error ?? "Failed", type: "error" });
      else after?.();
      router.refresh();
    });
  }

  function changeStatus(s: TaskStatus) {
    setStatusOpen(false);
    if (s === task.status) return;
    run(() => setTaskStatus(task.id, s, expectedUpdatedAt));
  }

  if (editing) {
    return (
      <div className="relative">
        <button onClick={() => setEditing(false)} className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-muted hover:text-ink-strong">
          <ChevronLeft size={16} /> Back to task
        </button>
        <TaskEditForm
          taskId={task.id}
          clients={clients}
          subjects={subjects}
          projectNodes={projectNodes}
          initial={{
            title: task.title,
            description: task.description,
            subject: task.subject,
            notes: task.notes,
            priority: task.priority,
            dueAt: task.revisedTargetDate ?? task.dueAt,
            tags: task.tags,
            approvalStatus: task.approvalStatus,
            revisedTargetDate: task.revisedTargetDate,
            startsAt: task.startsAt,
            endsAt: task.endsAt,
            allDay: task.allDay,
            recurrence: (task.recurrence as never) ?? null,
            recurrenceRule: task.recurrenceRule,
            projectNodeId: task.projectNodeId,
          }}
          expectedUpdatedAt={expectedUpdatedAt}
          isAdmin={me.isAdmin}
          onCancel={() => { setEditing(false); router.refresh(); }}
        />
      </div>
    );
  }

  return (
    <div className="relative">
      {/* ── CRIMSON HERO BAND ──
      
          Replaces the plain breadcrumb strip. The breadcrumb and the action
          cluster below are the SAME nodes that were here before, passed into
          the band as slots rather than rebuilt: those buttons carry real
          permission checks (`canEdit`, `me.isAdmin`) and server actions, and a
          copy of them made to change their colour is a copy that drifts. */}
      <TaskHeroBand
        taskId={task.id}
        title={task.title}
        statusLabel={statusLabels[task.status] ?? task.status}
        metaLine={[
          task.client,
          task.subject,
          (task.revisedTargetDate ?? task.dueAt)
            ? `Due ${formatDate(task.revisedTargetDate ?? task.dueAt)}`
            : null,
        ]
          .filter(Boolean)
          .join("  ·  ")}
        progressPct={progress}
        time={timePanel?.state ?? null}
        canOperate={Boolean(timePanel?.canOperate)}
        locked={locked}
        /* Back arrow ONLY. `WMS > Tasks > #2762` was three pieces of chrome
           that told the reader nothing they needed: the module never changes,
           "Tasks" is where the arrow already goes, and the hash is an internal
           row id — the task's own title sits two lines below in 20px black.
           What replaces it is the one control that strip really was: a way
           back. The status pill the band renders right after this is now the
           first thing the eye lands on. */
        breadcrumb={
          <Link
            href="/tasks"
            aria-label="Back to tasks"
            title="Back to tasks"
            className="grid h-8 w-8 place-items-center rounded-lg border border-white/25 bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <ChevronLeft size={16} strokeWidth={2.6} />
          </Link>
        }
        actions={
          <>

          {canEdit && (
            <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-[13px] font-bold text-white transition-colors hover:bg-white/20">
              <Pencil size={14} /> Edit Task
            </button>
          )}
          <button
            onClick={() => run(async () => { const r = await duplicateTask(task.id); if (r.ok) router.push(`/tasks/${r.id}`); return r; })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-[13px] font-bold text-white transition-colors hover:bg-white/20"
          >
            <Copy size={14} /> Duplicate
          </button>
          <div className="relative">
            <button onClick={() => setMenuOpen((v) => !v)} className="grid h-9 w-9 place-items-center rounded-lg border border-white/25 bg-white/10 text-white transition-colors hover:bg-white/20">
              <MoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 z-20 mt-1 w-44 rounded-xl border border-hairline bg-white p-1 shadow-lg">
                  <button onClick={() => { setMenuOpen(false); run(() => archiveTask(task.id)); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-ink-strong hover:bg-surface-soft">
                    <Archive size={14} /> Archive
                  </button>
                  {me.isAdmin && (
                    <button onClick={() => { setMenuOpen(false); if (confirm("Delete this task permanently?")) run(() => deleteTask(task.id), () => router.push("/tasks")); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-altus-red-deep hover:bg-[color-mix(in_srgb,var(--color-altus-red)_6%,white)]">
                      <Trash2 size={14} /> Delete
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          {!locked && (
            <button
              disabled={pending}
              onClick={() => run(() => (timePanel ? markDoneAction(task.id) : setTaskStatus(task.id, "done", expectedUpdatedAt)))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[13px] font-bold text-[#B80D22] shadow-xs transition-colors hover:bg-white/90 disabled:opacity-50"
            >
              {pending ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Mark as Done
            </button>
          )}
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_360px] gap-8 max-lg:grid-cols-1">
        {/* ── MAIN COLUMN ── */}
        <div className="min-w-0">
          {/* Title block */}
          <div className="mb-5">
            <div className="mb-3 flex flex-wrap items-center gap-2.5">
              {/* Status pill */}
              <div className="relative">
                <button onClick={() => setStatusOpen((v) => !v)} className="inline-flex items-center gap-1.5 rounded-full bg-surface-soft px-3.5 py-1.5 text-[13px] font-bold text-ink-strong hover:bg-hairline">
                  <span className="h-2 w-2 rounded-full bg-ink-subtle" /> {statusLabels[task.status] ?? task.status}
                  <ChevronDown size={13} />
                </button>
                {statusOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setStatusOpen(false)} />
                    <div className="absolute left-0 z-20 mt-1 w-52 rounded-xl border border-hairline bg-white p-1 shadow-lg">
                      {statusList.map((s) => (
                        <button key={s} onClick={() => changeStatus(s)} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] font-semibold hover:bg-surface-soft ${s === task.status ? "text-altus-red-deep" : "text-ink-strong"}`}>
                          {statusLabels[s] ?? s}
                          {s === task.status && <CheckCircle2 size={14} />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {/* Priority pill */}
              <span className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-bold" style={{ background: PRIORITY_TONE[task.priority]?.bg, color: PRIORITY_TONE[task.priority]?.fg }}>
                <Flag size={13} /> {PRIORITY_LABELS[task.priority] ?? task.priority}
              </span>
            </div>
            {/* THE TITLE AND THE PROGRESS CARD MOVED INTO THE HERO BAND.
                Both were rendered here as well, so leaving them would print the
                task title twice and the completion figure twice — once as a
                ring in the band, once as a bar six lines below it. The subject
                chip stays: the band shows it inside a single meta LINE, where a
                chip is the thing that makes it scannable. */}
            {task.subject && (
              <span className="inline-block rounded-lg bg-[color-mix(in_srgb,#B80D22_9%,white)] px-3 py-1 text-[12.5px] font-bold text-[#B80D22]">
                {task.subject}
              </span>
            )}
          </div>

          {/* Meta row — four separate pills, not four cells sharing one slab.
              Each fact gets its own hairline card so the eye can grab just the
              one it came for; the gap between them does the work the internal
              dividers used to. */}
          <div className="mb-6 grid grid-cols-4 gap-3 max-md:grid-cols-2">
            <Meta icon={<Building2 size={16} />} label="Client" value={task.client ?? "—"} />
            <MetaPerson label="Created By" name={task.creatorName} url={task.creatorAvatarUrl} sub={formatDate(task.createdAt)} />
            <MetaPerson label="Assigned To" name={task.doerName} url={task.doerAvatarUrl} dot />
            <Meta icon={<Calendar size={16} />} label="Due Date" value={formatDate(task.dueAt)} />
          </div>

          {/* Tabs */}
          <div className="mb-5 flex flex-wrap gap-1 border-b border-hairline">
            <TabBtn active={tab === "overview"} onClick={() => setTab("overview")} icon={<ListChecks size={14} />} label="Overview" />
            <TabBtn active={tab === "comments"} onClick={() => setTab("comments")} icon={<MessageSquare size={14} />} label="Comments" />
            <TabBtn active={tab === "attachments"} onClick={() => setTab("attachments")} icon={<Paperclip size={14} />} label="Attachments" count={attachments.length} />
            <TabBtn active={tab === "history"} onClick={() => setTab("history")} icon={<HistoryIcon size={14} />} label="History" />
            <TabBtn active={tab === "timelog"} onClick={() => setTab("timelog")} icon={<Timer size={14} />} label="Time Log" />
            <TabBtn active={tab === "related"} onClick={() => setTab("related")} icon={<Link2 size={14} />} label="Related" />
          </div>

          {/* Tab content */}
          {tab === "overview" && (
            <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-5 max-lg:grid-cols-1">
              <div className="flex flex-col gap-5">
                <Card title="Task Description">
                  {task.description ? (
                    <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-strong">{task.description}</p>
                  ) : (
                    <p className="text-[13.5px] text-ink-muted">No description.</p>
                  )}
                </Card>
                <Card title="Checklist" flush>
                  <TaskChecklist taskId={task.id} items={checklist} canEdit={canManageContent} />
                </Card>
              </div>
              {/* Task Details, then the attachment gallery directly beneath it.
                  The gallery used to sit in the reading column between the
                  checklist and nothing, wrapped in a <Card> that gave it a
                  SECOND "Attachments" heading — the component renders its own.
                  Here it reads as what it is: the files that belong to the
                  facts above them. */}
              <div className="flex min-w-0 flex-col gap-5">
                <TaskDetailsCard task={task} totalActiveSeconds={timePanel?.state.rollup.totalActiveSeconds ?? 0} canEdit={canManageContent} onEstimate={(m) => run(() => setTaskEstimatedMinutes(task.id, m))} />
                <TaskAttachments taskId={task.id} items={attachments} canEdit={canManageContent} />
              </div>
            </div>
          )}
          {tab === "comments" && (
            <div className="flex flex-col gap-4">
              <CommentInput taskId={task.id} me={{ name: me.name, avatarUrl: me.avatarUrl }} />
              <AuditFeed events={events} statusLabels={statusLabels} me={me} />
            </div>
          )}
          {tab === "attachments" && (
            <TaskAttachments taskId={task.id} items={attachments} canEdit={canManageContent} />
          )}
          {tab === "history" && <AuditFeed events={events} statusLabels={statusLabels} me={me} />}
          {tab === "timelog" && (
            timePanel ? <TaskTimePanel taskId={task.id} {...timePanel} /> : <Card title="Time Log"><p className="text-[13.5px] text-ink-muted">Time tracking is disabled.</p></Card>
          )}
          {tab === "related" && (
            <Card title="Related">
              {task.projectNodeId ? (
                <Link href={"/projects" as never} className="text-[13.5px] font-bold text-altus-red-deep hover:underline">Linked project ↗</Link>
              ) : (
                <p className="text-[13.5px] text-ink-muted">No related items.</p>
              )}
            </Card>
          )}
        </div>

        {/* ── RIGHT RAIL ── */}
        <aside className="flex flex-col gap-4">
          {timePanel && (
            <>
              <TaskTimelineRail entries={timePanel.state.timeline} />
              <TimeSpentCard taskId={task.id} state={timePanel.state} canOperate={timePanel.canOperate} locked={locked} onViewHistory={() => setTab("timelog")} />
            </>
          )}
        </aside>

        {/* ── AI ANALYSIS ──
            Spans the full width at the foot of both panes rather than sitting
            third in the rail. It is a read on the WHOLE task — the timeline,
            the effort and the due date together — so it belongs under all of
            them, not stacked below one of them in a 360px column where its two
            sentences wrapped to five lines. */}
        <div className="col-span-2 max-lg:col-span-1">
          <AIInsightsCard insight={insight} />
        </div>
      </div>
    </div>
  );
}

function TabBtn({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; count?: number }) {
  return (
    // The active line is a real `border-b-2` on the button, not an absolutely
    // positioned span: the strip sits on the row's own bottom border, so the
    // two now share a baseline instead of the indicator floating a pixel off
    // it. `-mb-px` pulls it over that border rather than stacking under it.
    <button
      onClick={onClick}
      className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-[13.5px] transition-colors ${
        active
          ? "border-[#B80D22] font-bold text-[#B80D22]"
          : "border-transparent font-bold text-ink-muted hover:text-ink-strong"
      }`}
    >
      {icon}
      {label}
      {count != null && count > 0 && <span className="rounded-full bg-surface-soft px-1.5 py-0.5 text-[10.5px] font-bold text-ink-muted">{count}</span>}
    </button>
  );
}

/** Every section on the detail screen is one of these: white card, one warm
 *  hairline, on the beige canvas. The separation comes from the border and the
 *  gap between cards — no dark panel needed to tell two blocks apart. */
function Card({ title, children, flush }: { title: string; children: React.ReactNode; flush?: boolean }) {
  return (
    <section className="rounded-2xl border border-[#EBE7E0] bg-white p-4 shadow-xs">
      <h2 className="mb-3 text-[14px] font-black text-ink-strong">{title}</h2>
      <div className={flush ? "" : ""}>{children}</div>
    </section>
  );
}

/** One metadata pill — CLIENT / DUE DATE. Shares its shell with
 *  <MetaPerson> via META_PILL so the four never drift apart. */
const META_PILL =
  "flex items-center gap-3 rounded-xl border border-[#E6E1D8] bg-[#F7F4EF] p-3 text-slate-800";
/** Pill label / value — stated, not inherited: these sit on beige, where
 *  `text-ink-subtle` was washing the names out to near-illegible. */
const META_LABEL = "text-[11px] font-bold uppercase tracking-wide text-slate-500";
const META_VALUE = "truncate text-[13.5px] font-bold text-slate-800";

function Meta({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className={META_PILL}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#E6E1D8] bg-white text-slate-600">{icon}</span>
      <div className="min-w-0">
        <div className={META_LABEL}>{label}</div>
        <div className={META_VALUE}>{value}</div>
      </div>
    </div>
  );
}

function MetaPerson({ label, name, url, sub, dot }: { label: string; name: string | null; url?: string | null; sub?: string; dot?: boolean }) {
  return (
    <div className={META_PILL}>
      <Avatar name={name} url={url} size={36} />
      <div className="min-w-0">
        <div className={META_LABEL}>{label}</div>
        <div className={`flex items-center gap-1.5 ${META_VALUE}`}>
          {name ?? "—"}
          {dot && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />}
          {sub && <span className="font-medium text-slate-500">· {sub}</span>}
        </div>
      </div>
    </div>
  );
}

function TaskDetailsCard({ task, totalActiveSeconds, canEdit, onEstimate }: { task: TaskDetailModel; totalActiveSeconds: number; canEdit: boolean; onEstimate: (m: number | null) => void }) {
  const [editing, setEditing] = React.useState(false);
  const [val, setVal] = React.useState(task.estimatedMinutes ? String(task.estimatedMinutes) : "");
  return (
    <section className="h-fit rounded-2xl border border-[#EBE7E0] bg-white p-4 shadow-xs">
      <h2 className="mb-4 text-[14px] font-black text-ink-strong">Task Details</h2>
      <div className="flex flex-col gap-3.5">
        <Row icon={<Flag size={15} />} label="Priority" value={<span className="rounded-full px-2 py-0.5 text-[12px] font-bold" style={{ background: PRIORITY_TONE[task.priority]?.bg, color: PRIORITY_TONE[task.priority]?.fg }}>{PRIORITY_LABELS[task.priority] ?? task.priority}</span>} />
        <Row icon={<Layers size={15} />} label="Category" value={<span className="text-[13.5px] font-bold text-ink-strong">{task.subject ?? "—"}</span>} />
        <Row icon={<Building2 size={15} />} label="Module" value={<span className="text-[13.5px] font-bold text-ink-strong">WMS</span>} />
        <Row
          icon={<Clock3 size={15} />}
          label="Estimated Time"
          value={
            editing ? (
              <span className="flex items-center gap-1">
                <input autoFocus value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9]/g, ""))} placeholder="min" className="w-16 rounded-md border border-hairline px-2 py-1 text-[12.5px] outline-none focus:border-altus-red" />
                <button onClick={() => { onEstimate(val ? Number(val) : null); setEditing(false); }} className="rounded-md bg-ink-strong px-2 py-1 text-[11px] font-bold text-white">Save</button>
              </span>
            ) : (
              <button disabled={!canEdit} onClick={() => setEditing(true)} className={`text-[13.5px] font-bold text-ink-strong ${canEdit ? "hover:text-altus-red-deep" : ""}`}>
                {formatEstimate(task.estimatedMinutes)}
              </button>
            )
          }
        />
        <Row icon={<Timer size={15} />} label="Actual Time" value={<span className="text-[13.5px] font-bold text-ink-strong">{formatMinutesLabel(totalActiveSeconds)}</span>} />
        <Row
          icon={<TagIcon size={15} />}
          label="Tags"
          value={
            <span className="flex flex-wrap justify-end gap-1">
              {(task.tags ?? []).length > 0 ? (task.tags ?? []).map((t) => <span key={t} className="rounded-md bg-[color-mix(in_srgb,#B80D22_9%,white)] px-2 py-0.5 text-[11.5px] font-bold text-[#B80D22]">{t}</span>) : <span className="text-[13px] text-ink-subtle">—</span>}
            </span>
          }
        />
      </div>
    </section>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-[13px] font-semibold text-ink-muted">
        <span className="text-ink-subtle">{icon}</span>
        {label}
      </span>
      <div className="text-right">{value}</div>
    </div>
  );
}
