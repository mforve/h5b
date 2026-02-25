import React, { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search, Plus, ChevronLeft, ChevronRight, Trash2, Copy } from "lucide-react";

/**
 * RealtyCalendar-like гостиничный календарь бронирований.
 * - 11 номеров (строки)
 * - по дням (колонки)
 * - бронь с временем заезда/выезда
 * - карточка клиента и заметки
 * - хранение в localStorage
 */

// ---------- Types ----------

type Room = { id: string; name: string };

type Client = {
  fullName: string;
  phone: string;
  email?: string;
  documentId?: string;
};

type Booking = {
  id: string;
  roomId: string;
  startISO: string; // inclusive
  endISO: string; // exclusive
  client: Client;
  notes?: string;
  status: "confirmed" | "tentative" | "cancelled";
  createdAtISO: string;
};

// ---------- Helpers (no deps) ----------

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toISODate(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDays(d: Date, days: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function minutesBetween(a: Date, b: Date) {
  return Math.round((b.getTime() - a.getTime()) / 60000);
}

function formatDateHuman(d: Date) {
  const dd = pad2(d.getDate());
  const mm = pad2(d.getMonth() + 1);
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function formatTimeHuman(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatRangeHuman(start: Date, end: Date) {
  return `${formatDateHuman(start)} ${formatTimeHuman(start)} → ${formatDateHuman(end)} ${formatTimeHuman(end)}`;
}

function parseLocalDateTime(date: string, time: string) {
  // date: YYYY-MM-DD, time: HH:mm
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const x = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
  return x;
}

function intersects(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart < bEnd && bStart < aEnd;
}

function uid() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

// ---------- Storage ----------

const LS_KEY = "hotel_calendar_bookings_v1";

function loadBookings(): Booking[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data as Booking[];
  } catch {
    return [];
  }
}

function saveBookings(b: Booking[]) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(b));
  } catch {
    // ignore
  }
}

// ---------- UI Constants ----------

const ROOMS: Room[] = Array.from({ length: 11 }).map((_, i) => ({
  id: `room-${i + 1}`,
  name: `Номер ${i + 1}`,
}));

const DAY_COUNT = 21; // видимый горизонт (3 недели)

const STATUS_META: Record<Booking["status"], { label: string; className: string }>= {
  confirmed: { label: "Подтверждено", className: "bg-emerald-500/15 text-emerald-700 border-emerald-200" },
  tentative: { label: "Предварительно", className: "bg-amber-500/15 text-amber-800 border-amber-200" },
  cancelled: { label: "Отменено", className: "bg-zinc-500/15 text-zinc-700 border-zinc-200" },
};

// ---------- Main Component ----------

export default function HotelBookingCalendarPage() {
  const [anchorDate, setAnchorDate] = useState(() => startOfDay(new Date()));
  const [bookings, setBookings] = useState<Booking[]>(() => {
    // SSR-safe: localStorage only in effect; but in this environment it's client
    try {
      return loadBookings();
    } catch {
      return [];
    }
  });

  useEffect(() => {
    saveBookings(bookings);
  }, [bookings]);

  const [query, setQuery] = useState("");

  // selection via drag
  const [drag, setDrag] = useState<null | {
    roomId: string;
    startIndex: number;
    endIndex: number;
  }>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);

  // form state
  const [form, setForm] = useState(() => ({
    roomId: ROOMS[0].id,
    startDate: toISODate(new Date()),
    startTime: "14:00",
    endDate: toISODate(addDays(new Date(), 1)),
    endTime: "12:00",
    fullName: "",
    phone: "",
    email: "",
    documentId: "",
    notes: "",
    status: "confirmed" as Booking["status"],
  }));

  const gridStart = useMemo(() => startOfDay(anchorDate), [anchorDate]);
  const days = useMemo(() => Array.from({ length: DAY_COUNT }, (_, i) => addDays(gridStart, i)), [gridStart]);

  const filteredBookings = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bookings;
    return bookings.filter((b) => {
      const r = ROOMS.find((x) => x.id === b.roomId)?.name ?? b.roomId;
      return (
        r.toLowerCase().includes(q) ||
        b.client.fullName.toLowerCase().includes(q) ||
        (b.client.phone || "").toLowerCase().includes(q) ||
        (b.client.email || "").toLowerCase().includes(q) ||
        (b.notes || "").toLowerCase().includes(q)
      );
    });
  }, [bookings, query]);

  const bookingsByRoom = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const r of ROOMS) map.set(r.id, []);
    for (const b of filteredBookings) {
      const arr = map.get(b.roomId) || [];
      arr.push(b);
      map.set(b.roomId, arr);
    }
    for (const [k, arr] of map.entries()) {
      arr.sort((a, b) => new Date(a.startISO).getTime() - new Date(b.startISO).getTime());
      map.set(k, arr);
    }
    return map;
  }, [filteredBookings]);

  function openCreateWithSelection(roomId: string, startIndex: number, endIndex: number) {
    const s = days[Math.min(startIndex, endIndex)];
    const e = addDays(days[Math.max(startIndex, endIndex)], 1);

    setEditingBookingId(null);
    setForm((f) => ({
      ...f,
      roomId,
      startDate: toISODate(s),
      endDate: toISODate(e),
      // стандартные времена
      startTime: "14:00",
      endTime: "12:00",
      fullName: "",
      phone: "",
      email: "",
      documentId: "",
      notes: "",
      status: "confirmed",
    }));
    setModalOpen(true);
  }

  function openEdit(booking: Booking) {
    const s = new Date(booking.startISO);
    const e = new Date(booking.endISO);

    setEditingBookingId(booking.id);
    setForm({
      roomId: booking.roomId,
      startDate: toISODate(s),
      startTime: `${pad2(s.getHours())}:${pad2(s.getMinutes())}`,
      endDate: toISODate(e),
      endTime: `${pad2(e.getHours())}:${pad2(e.getMinutes())}`,
      fullName: booking.client.fullName,
      phone: booking.client.phone,
      email: booking.client.email || "",
      documentId: booking.client.documentId || "",
      notes: booking.notes || "",
      status: booking.status,
    });
    setModalOpen(true);
  }

  function removeBooking(id: string) {
    setBookings((prev) => prev.filter((b) => b.id !== id));
  }

  function validateAndBuildBooking(): { ok: true; booking: Booking } | { ok: false; msg: string } {
    if (!form.roomId) return { ok: false, msg: "Выберите номер" };
    if (!form.fullName.trim()) return { ok: false, msg: "Укажите имя клиента" };
    if (!form.phone.trim()) return { ok: false, msg: "Укажите телефон клиента" };

    const start = parseLocalDateTime(form.startDate, form.startTime);
    const end = parseLocalDateTime(form.endDate, form.endTime);

    if (!(start instanceof Date) || isNaN(start.getTime())) return { ok: false, msg: "Некорректная дата/время заезда" };
    if (!(end instanceof Date) || isNaN(end.getTime())) return { ok: false, msg: "Некорректная дата/время выезда" };
    if (end <= start) return { ok: false, msg: "Выезд должен быть позже заезда" };

    // конфликт только с активными бронями
    const relevant = bookings.filter((b) => b.roomId === form.roomId && b.status !== "cancelled" && b.id !== editingBookingId);
    for (const b of relevant) {
      const bs = new Date(b.startISO);
      const be = new Date(b.endISO);
      if (intersects(start, end, bs, be)) {
        return { ok: false, msg: `Конфликт с бронью: ${b.client.fullName} (${formatRangeHuman(bs, be)})` };
      }
    }

    const booking: Booking = {
      id: editingBookingId || uid(),
      roomId: form.roomId,
      startISO: start.toISOString(),
      endISO: end.toISOString(),
      client: {
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || undefined,
        documentId: form.documentId.trim() || undefined,
      },
      notes: form.notes.trim() || undefined,
      status: form.status,
      createdAtISO: editingBookingId
        ? (bookings.find((b) => b.id === editingBookingId)?.createdAtISO || new Date().toISOString())
        : new Date().toISOString(),
    };

    return { ok: true, booking };
  }

  const [formError, setFormError] = useState<string>("");

  function submitForm() {
    const res = validateAndBuildBooking();
    if (!res.ok) {
      setFormError(res.msg);
      return;
    }

    setBookings((prev) => {
      const without = prev.filter((b) => b.id !== res.booking.id);
      return [...without, res.booking].sort((a, b) => new Date(a.startISO).getTime() - new Date(b.startISO).getTime());
    });

    setFormError("");
    setModalOpen(false);
  }

  // ---------- Rendering: grid geometry ----------

  const headerRef = useRef<HTMLDivElement | null>(null);

  const CELL_W = 44; // px per day
  const ROW_H = 44;

  function bookingToSpan(b: Booking) {
    const s = new Date(b.startISO);
    const e = new Date(b.endISO);

    // Determine overlap with visible range [gridStart, gridStart + DAY_COUNT)
    const rangeStart = new Date(gridStart);
    const rangeEnd = addDays(gridStart, DAY_COUNT);

    if (!(s < rangeEnd && e > rangeStart)) return null;

    // day indices
    const startDayIndex = Math.floor(minutesBetween(rangeStart, s) / (60 * 24));
    const endDayIndex = Math.ceil(minutesBetween(rangeStart, e) / (60 * 24));

    const left = clamp(startDayIndex, 0, DAY_COUNT) * CELL_W;
    const right = clamp(endDayIndex, 0, DAY_COUNT) * CELL_W;

    // intra-day time hint -> tiny gradient width markers
    const startMinutes = s.getHours() * 60 + s.getMinutes();
    const endMinutes = e.getHours() * 60 + e.getMinutes();

    return {
      left,
      width: Math.max(6, right - left),
      start,
      end,
      startMinutes,
      endMinutes,
    };
  }

  function onCellMouseDown(roomId: string, dayIndex: number) {
    setDrag({ roomId, startIndex: dayIndex, endIndex: dayIndex });
  }

  function onCellMouseEnter(roomId: string, dayIndex: number) {
    setDrag((d) => {
      if (!d) return d;
      if (d.roomId !== roomId) return d;
      return { ...d, endIndex: dayIndex };
    });
  }

  function onMouseUp() {
    if (!drag) return;
    const { roomId, startIndex, endIndex } = drag;
    setDrag(null);
    openCreateWithSelection(roomId, startIndex, endIndex);
  }

  useEffect(() => {
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, [drag]);

  function isCellSelected(roomId: string, dayIndex: number) {
    if (!drag) return false;
    if (drag.roomId !== roomId) return false;
    const a = Math.min(drag.startIndex, drag.endIndex);
    const b = Math.max(drag.startIndex, drag.endIndex);
    return dayIndex >= a && dayIndex <= b;
  }

  // ---------- Export helper ----------
  function exportJSON() {
    const blob = new Blob([JSON.stringify(bookings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bookings-${toISODate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJSON(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || "[]"));
        if (!Array.isArray(data)) return;
        // basic sanitize
        const next: Booking[] = data
          .filter((x: any) => x && typeof x === "object")
          .map((x: any) => ({
            id: String(x.id || uid()),
            roomId: String(x.roomId || ROOMS[0].id),
            startISO: String(x.startISO || new Date().toISOString()),
            endISO: String(x.endISO || addDays(new Date(), 1).toISOString()),
            client: {
              fullName: String(x.client?.fullName || ""),
              phone: String(x.client?.phone || ""),
              email: x.client?.email ? String(x.client.email) : undefined,
              documentId: x.client?.documentId ? String(x.client.documentId) : undefined,
            },
            notes: x.notes ? String(x.notes) : undefined,
            status: (x.status === "confirmed" || x.status === "tentative" || x.status === "cancelled") ? x.status : "confirmed",
            createdAtISO: String(x.createdAtISO || new Date().toISOString()),
          }));
        setBookings(next);
      } catch {
        // ignore
      }
    };
    reader.readAsText(file);
  }

  return (
    <div className="p-4 md:p-6 space-y-4">
      <Card className="rounded-2xl shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-xl md:text-2xl">Управление бронированием (11 номеров)</CardTitle>
              <div className="text-sm text-muted-foreground">Выделите мышью диапазон дат в строке номера → добавьте клиента и время.</div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск: имя, телефон, номер, заметки"
                  className="pl-8 w-full sm:w-[320px]"
                />
              </div>

              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditingBookingId(null);
                    setForm((f) => ({
                      ...f,
                      roomId: ROOMS[0].id,
                      startDate: toISODate(new Date()),
                      endDate: toISODate(addDays(new Date(), 1)),
                      startTime: "14:00",
                      endTime: "12:00",
                      fullName: "",
                      phone: "",
                      email: "",
                      documentId: "",
                      notes: "",
                      status: "confirmed",
                    }));
                    setModalOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Новая бронь
                </Button>
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button variant="outline" size="icon" onClick={() => setAnchorDate(addDays(anchorDate, -7))} aria-label="Назад">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button variant="outline" size="icon" onClick={() => setAnchorDate(addDays(anchorDate, 7))} aria-label="Вперед">
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button variant="outline" onClick={() => setAnchorDate(startOfDay(new Date()))}>Сегодня</Button>
              </div>

              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={exportJSON} title="Выгрузить JSON">
                  <Copy className="h-4 w-4 mr-2" />
                  Экспорт
                </Button>
                <label className="inline-flex">
                  <Input
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) importJSON(f);
                      e.currentTarget.value = "";
                    }}
                  />
                  <Button variant="outline" asChild title="Импорт JSON">
                    <span>Импорт</span>
                  </Button>
                </label>
                <Button
                  variant="destructive"
                  onClick={() => {
                    if (confirm("Очистить все бронирования?")) setBookings([]);
                  }}
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  Очистить
                </Button>
              </div>
            </div>

            <div className="text-sm text-muted-foreground">
              Показано: <span className="font-medium text-foreground">{formatDateHuman(days[0])}</span> —{" "}
              <span className="font-medium text-foreground">{formatDateHuman(days[days.length - 1])}</span>
            </div>

            {/* Grid */}
            <div className="overflow-auto rounded-2xl border bg-background">
              <div className="min-w-[980px]" style={{ width: 220 + DAY_COUNT * CELL_W }}>
                {/* Header */}
                <div ref={headerRef} className="sticky top-0 z-10 bg-background border-b">
                  <div className="flex">
                    <div className="w-[220px] shrink-0 border-r px-3 py-2">
                      <div className="text-xs text-muted-foreground">Номер</div>
                      <div className="text-sm font-medium">Календарь</div>
                    </div>
                    <div className="flex" style={{ width: DAY_COUNT * CELL_W }}>
                      {days.map((d, i) => {
                        const isToday = sameDay(d, new Date());
                        const weekend = [0, 6].includes(d.getDay());
                        return (
                          <div
                            key={i}
                            className={
                              "border-r px-1 py-2 text-center" +
                              (weekend ? " bg-muted/40" : "") +
                              (isToday ? " bg-primary/10" : "")
                            }
                            style={{ width: CELL_W }}
                          >
                            <div className="text-[11px] text-muted-foreground">{["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][d.getDay()]}</div>
                            <div className="text-sm font-medium">{d.getDate()}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Rows */}
                <div className="divide-y">
                  {ROOMS.map((room) => {
                    const roomBookings = bookingsByRoom.get(room.id) || [];
                    return (
                      <div key={room.id} className="flex relative" style={{ height: ROW_H }}>
                        <div className="w-[220px] shrink-0 border-r px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold">{room.name}</div>
                            <div className="text-[11px] text-muted-foreground">{room.id}</div>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openCreateWithSelection(room.id, 0, 0)}
                            title="Добавить бронь"
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>

                        {/* Day cells */}
                        <div className="flex relative" style={{ width: DAY_COUNT * CELL_W }}>
                          {days.map((d, di) => {
                            const weekend = [0, 6].includes(d.getDay());
                            const selected = isCellSelected(room.id, di);
                            const isToday = sameDay(d, new Date());
                            return (
                              <div
                                key={di}
                                onMouseDown={() => onCellMouseDown(room.id, di)}
                                onMouseEnter={() => onCellMouseEnter(room.id, di)}
                                className={
                                  "border-r h-full cursor-crosshair" +
                                  (weekend ? " bg-muted/40" : "") +
                                  (selected ? " bg-primary/15" : "") +
                                  (isToday ? " ring-inset ring-1 ring-primary/20" : "")
                                }
                                style={{ width: CELL_W }}
                                title={`Выделить: ${formatDateHuman(d)}`}
                              />
                            );
                          })}

                          {/* Booking bars overlay */}
                          <div className="absolute inset-0 pointer-events-none">
                            {roomBookings.map((b) => {
                              const span = bookingToSpan(b);
                              if (!span) return null;

                              const meta = STATUS_META[b.status];

                              // simple time markers: start and end within day (if edges visible)
                              const showStartMarker = span.left >= 0 && span.left <= DAY_COUNT * CELL_W;
                              const showEndMarker = span.left + span.width >= 0 && span.left + span.width <= DAY_COUNT * CELL_W;

                              return (
                                <div
                                  key={b.id}
                                  className="absolute top-1.5 h-[32px] rounded-xl border shadow-sm pointer-events-auto overflow-hidden"
                                  style={{ left: span.left + 2, width: Math.max(12, span.width - 4) }}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => openEdit(b)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") openEdit(b);
                                  }}
                                >
                                  <div className={`h-full w-full flex items-center gap-2 px-2 ${meta.className}`}>
                                    <span className="truncate text-xs font-medium">{b.client.fullName}</span>
                                    <span className="ml-auto text-[11px] opacity-80">{formatTimeHuman(span.start)}–{formatTimeHuman(span.end)}</span>
                                  </div>
                                  {showStartMarker && (
                                    <div
                                      className="absolute left-0 top-0 bottom-0 w-1 bg-primary/40"
                                      title={`Заезд: ${formatDateHuman(span.start)} ${formatTimeHuman(span.start)}`}
                                    />
                                  )}
                                  {showEndMarker && (
                                    <div
                                      className="absolute right-0 top-0 bottom-0 w-1 bg-primary/40"
                                      title={`Выезд: ${formatDateHuman(span.end)} ${formatTimeHuman(span.end)}`}
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              <Badge variant="outline" className={STATUS_META.confirmed.className}>Подтверждено</Badge>
              <Badge variant="outline" className={STATUS_META.tentative.className}>Предварительно</Badge>
              <Badge variant="outline" className={STATUS_META.cancelled.className}>Отменено</Badge>
              <div className="text-xs text-muted-foreground ml-auto">Хранение: localStorage (можно заменить на API)</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Modal */}
      <Dialog open={modalOpen} onOpenChange={(o) => { setModalOpen(o); if (!o) setFormError(""); }}>
        <DialogContent className="max-w-[760px] rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editingBookingId ? "Редактировать бронь" : "Новая бронь"}</DialogTitle>
          </DialogHeader>

          <Tabs defaultValue="booking" className="w-full">
            <TabsList className="grid grid-cols-2 w-full">
              <TabsTrigger value="booking">Бронирование</TabsTrigger>
              <TabsTrigger value="client">Клиент</TabsTrigger>
            </TabsList>

            <TabsContent value="booking" className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Номер</Label>
                  <Select value={form.roomId} onValueChange={(v) => setForm((f) => ({ ...f, roomId: v }))}>
                    <SelectTrigger className="rounded-xl">
                      <SelectValue placeholder="Выберите номер" />
                    </SelectTrigger>
                    <SelectContent>
                      {ROOMS.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Статус</Label>
                  <Select value={form.status} onValueChange={(v: any) => setForm((f) => ({ ...f, status: v }))}>
                    <SelectTrigger className="rounded-xl">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="confirmed">Подтверждено</SelectItem>
                      <SelectItem value="tentative">Предварительно</SelectItem>
                      <SelectItem value="cancelled">Отменено</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Заезд (дата)</Label>
                  <Input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                    className="rounded-xl"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Заезд (время)</Label>
                  <Input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                    className="rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Выезд (дата)</Label>
                  <Input
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
                    className="rounded-xl"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Выезд (время)</Label>
                  <Input
                    type="time"
                    value={form.endTime}
                    onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                    className="rounded-xl"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Заметки</Label>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Комментарий: тариф, кол-во гостей, особые пожелания…"
                  className="rounded-xl min-h-[90px]"
                />
              </div>
            </TabsContent>

            <TabsContent value="client" className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2 md:col-span-2">
                  <Label>ФИО</Label>
                  <Input
                    value={form.fullName}
                    onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                    placeholder="Иванов Иван"
                    className="rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Телефон</Label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+420 …"
                    className="rounded-xl"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Email</Label>
                  <Input
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="name@example.com"
                    className="rounded-xl"
                  />
                </div>

                <div className="space-y-2 md:col-span-2">
                  <Label>Документ / паспорт (опционально)</Label>
                  <Input
                    value={form.documentId}
                    onChange={(e) => setForm((f) => ({ ...f, documentId: e.target.value }))}
                    placeholder="AA123456"
                    className="rounded-xl"
                  />
                </div>
              </div>

              <div className="rounded-xl border p-3 bg-muted/30 text-sm">
                <div className="font-medium mb-1">Подсказка</div>
                <div className="text-muted-foreground">
                  Можно хранить «карточку клиента» отдельно и подставлять из базы (CRM). Сейчас данные сохраняются внутри брони.
                </div>
              </div>
            </TabsContent>
          </Tabs>

          {formError ? <div className="text-sm text-destructive">{formError}</div> : null}

          <DialogFooter className="gap-2 sm:gap-0">
            {editingBookingId ? (
              <Button
                variant="destructive"
                onClick={() => {
                  if (confirm("Удалить бронь?")) {
                    removeBooking(editingBookingId);
                    setModalOpen(false);
                  }
                }}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Удалить
              </Button>
            ) : null}

            <div className="flex-1" />
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Отмена
            </Button>
            <Button onClick={submitForm}>{editingBookingId ? "Сохранить" : "Создать"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
