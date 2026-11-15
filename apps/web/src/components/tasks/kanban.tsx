"use client";

import { useEffect, useState } from "react";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ListChecks } from "lucide-react";
import type { TaskDTO, TaskStatus } from "@orbit/shared";
import { isPendingTask, useUpdateTask } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";
import { DueLabel } from "./due-label";
import { PriorityFlag, ProjectTag, STATUS_META } from "./meta";
import { useOpenTask } from "./use-open-task";

const COLUMNS = ["TODO", "IN_PROGRESS", "DONE"] as const satisfies TaskStatus[];
type Column = (typeof COLUMNS)[number];
type Board = Record<Column, TaskDTO[]>;
const GAP = 1024;

function toBoard(tasks: TaskDTO[]): Board {
  const board: Board = { TODO: [], IN_PROGRESS: [], DONE: [] };
  for (const t of tasks) if (t.status in board) board[t.status as Column].push(t);
  for (const col of COLUMNS) board[col].sort((a, b) => a.position - b.position);
  return board;
}

function findColumn(board: Board, id: string): Column | undefined {
  if ((COLUMNS as readonly string[]).includes(id)) return id as Column;
  return COLUMNS.find((c) => board[c].some((t) => t.id === id));
}

/** A position between the neighbours at `index`, so only the moved card needs saving. */
function positionAt(list: TaskDTO[], index: number) {
  const prev = list[index - 1]?.position;
  const next = list[index + 1]?.position;
  if (prev !== undefined && next !== undefined) return (prev + next) / 2;
  if (prev !== undefined) return prev + GAP;
  if (next !== undefined) return next - GAP;
  return GAP;
}

function Card({ task, overlay }: { task: TaskDTO; overlay?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-surface p-3 text-left shadow-sm",
        overlay && "rotate-2 shadow-xl ring-2 ring-accent/30",
      )}
    >
      <div className="flex items-start gap-2">
        <p className={cn("flex-1 text-sm", task.status === "DONE" && "text-muted line-through")}>{task.title}</p>
        <PriorityFlag priority={task.priority} />
      </div>
      {task.description?.trim() && <p className="mt-1 line-clamp-2 whitespace-pre-line text-xs text-muted">{task.description.trim()}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <DueLabel task={task} />
        {task.subtaskCount.total > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <ListChecks className="size-3.5" />
            {task.subtaskCount.done}/{task.subtaskCount.total}
          </span>
        )}
        <ProjectTag project={task.project} />
        {task.assignee && (
          <span className="ml-auto">
            <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size={20} />
          </span>
        )}
      </div>
    </div>
  );
}

function SortableCard({ task }: { task: TaskDTO }) {
  const { openTask } = useOpenTask();
  const pending = isPendingTask(task); // still saving: shown, but can't be opened or dragged yet
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: pending });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("cursor-grab touch-none active:cursor-grabbing", isDragging && "opacity-40", pending && "pointer-events-none opacity-60")}
      aria-busy={pending || undefined}
      onClick={() => !pending && openTask(task.id)}
      {...attributes}
      {...listeners}
    >
      <Card task={task} />
    </div>
  );
}

function ColumnView({ column, tasks }: { column: Column; tasks: TaskDTO[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <div className="flex w-72 shrink-0 flex-col md:w-auto md:flex-1">
      <h3 className="mb-2 flex items-center gap-2 px-1 text-sm font-medium">
        {STATUS_META[column].label} <span className="font-normal text-muted">{tasks.length}</span>
      </h3>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className={cn("flex min-h-32 flex-1 flex-col gap-2 rounded-xl bg-foreground/[0.03] p-2 transition-colors", isOver && "bg-accent/5")}
        >
          {tasks.map((t) => (
            <SortableCard key={t.id} task={t} />
          ))}
        </div>
      </SortableContext>
    </div>
  );
}

export function Kanban({ tasks }: { tasks: TaskDTO[] }) {
  const update = useUpdateTask();
  const [board, setBoard] = useState(() => toBoard(tasks));
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), // small threshold so clicks still open the task
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!activeId) setBoard(toBoard(tasks));
  }, [tasks, activeId]);

  const active = activeId ? COLUMNS.flatMap((c) => board[c]).find((t) => t.id === activeId) : null;

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  // Move the card between columns live while dragging.
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const from = findColumn(board, String(active.id));
    const to = findColumn(board, String(over.id));
    if (!from || !to || from === to) return;
    setBoard((b) => {
      const card = b[from].find((t) => t.id === active.id)!;
      const overIndex = b[to].findIndex((t) => t.id === over.id);
      const insertAt = overIndex === -1 ? b[to].length : overIndex;
      const target = [...b[to]];
      target.splice(insertAt, 0, card);
      return { ...b, [from]: b[from].filter((t) => t.id !== active.id), [to]: target };
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    const id = String(active.id);
    const column = findColumn(board, id);
    const original = tasks.find((t) => t.id === id);
    if (!over || !column || !original) return setBoard(toBoard(tasks));

    let list = board[column];
    const from = list.findIndex((t) => t.id === id);
    const overIndex = list.findIndex((t) => t.id === over.id);
    if (overIndex !== -1 && overIndex !== from) list = arrayMove(list, from, overIndex);
    const index = list.findIndex((t) => t.id === id);
    const position = positionAt(list, index);

    const moved = { ...list[index], position, status: column };
    setBoard((b) => ({ ...b, [column]: list.map((t) => (t.id === id ? moved : t)) }));
    if (original.status !== column || original.position !== position) {
      update.mutate({ id, patch: { position, ...(original.status !== column && { status: column }) } });
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setBoard(toBoard(tasks));
      }}
    >
      <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-4 md:mx-0 md:px-0">
        {COLUMNS.map((c) => (
          <ColumnView key={c} column={c} tasks={board[c]} />
        ))}
      </div>
      <DragOverlay>{active && <Card task={active} overlay />}</DragOverlay>
    </DndContext>
  );
}
