<?php
declare(strict_types=1);

header("Content-Type: application/json; charset=utf-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET,POST,PUT,DELETE,OPTIONS");
header("Access-Control-Allow-Headers: Content-Type");
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { exit; }

function json_in(): array {
  $raw = file_get_contents("php://input");
  if (!$raw) return [];
  $data = json_decode($raw, true);
  return is_array($data) ? $data : [];
}

function out($data, int $code=200): void {
  http_response_code($code);
  echo json_encode($data, JSON_UNESCAPED_UNICODE);
  exit;
}

function db(): PDO {
  static $pdo = null;
  if ($pdo) return $pdo;

  $host = "127.0.0.1";
  $db   = "hotel_calendar";
  $user = "root";
  $pass = ""; // Laragon default обычно пустой
  $charset = "utf8mb4";

  $dsn = "mysql:host=$host;dbname=$db;charset=$charset";
  $pdo = new PDO($dsn, $user, $pass, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
  ]);
  return $pdo;
}

function audit(string $type, int $id, string $action, $before, $after): void {
  $pdo = db();
  $stmt = $pdo->prepare("INSERT INTO audit_log(entity_type, entity_id, action, before_json, after_json) VALUES (?,?,?,?,?)");
  $stmt->execute([
    $type, $id, $action,
    $before ? json_encode($before, JSON_UNESCAPED_UNICODE) : null,
    $after ? json_encode($after, JSON_UNESCAPED_UNICODE) : null
  ]);
}

function get_room(int $id): ?array {
  $pdo = db();
  $st = $pdo->prepare("SELECT * FROM rooms WHERE id=?");
  $st->execute([$id]);
  $r = $st->fetch();
  return $r ?: null;
}

function get_rate(int $id): ?array {
  $pdo = db();
  $st = $pdo->prepare("SELECT * FROM room_rates WHERE id=?");
  $st->execute([$id]);
  $r = $st->fetch();
  return $r ?: null;
}

function get_booking(int $id): ?array {
  $pdo = db();
  $st = $pdo->prepare("SELECT * FROM bookings WHERE id=?");
  $st->execute([$id]);
  $b = $st->fetch();
  if (!$b) return null;

  $st2 = $pdo->prepare("SELECT room_id FROM booking_rooms WHERE booking_id=?");
  $st2->execute([$id]);
  $roomIds = array_map(fn($x)=> (int)$x['room_id'], $st2->fetchAll());
  $b['room_ids'] = $roomIds;
  return $b;
}

$method = $_SERVER['REQUEST_METHOD'];
$path = $_GET['path'] ?? ''; // например: ?path=rooms или bookings/5
$parts = array_values(array_filter(explode('/', $path)));

$entity = $parts[0] ?? '';
$id = isset($parts[1]) ? (int)$parts[1] : 0;

try {
  $pdo = db();

  /* ----------------------------- ROOMS ----------------------------- */
  if ($entity === 'rooms') {
    if ($method === 'GET') {
      $includeDeleted = ($_GET['include_deleted'] ?? '0') === '1';
      $q = $includeDeleted ? "" : "WHERE is_deleted=0";
      $rows = $pdo->query("SELECT * FROM rooms $q ORDER BY sort_order, id")->fetchAll();
      out(["rooms"=>$rows]);
    }

    if ($method === 'POST') {
      $in = json_in();
      $name = trim((string)($in['name'] ?? ''));
      if ($name === '') out(["error"=>"name required"], 400);

      $sort = (int)($in['sort_order'] ?? 0);
      $st = $pdo->prepare("INSERT INTO rooms(name, sort_order) VALUES(?,?)");
      $st->execute([$name, $sort]);
      $newId = (int)$pdo->lastInsertId();
      $after = get_room($newId);
      audit('room', $newId, 'create', null, $after);
      out(["room"=>$after], 201);
    }

    if ($method === 'PUT' && $id > 0) {
      $before = get_room($id);
      if (!$before) out(["error"=>"not found"], 404);

      $in = json_in();
      $name = trim((string)($in['name'] ?? $before['name']));
      $sort = array_key_exists('sort_order',$in) ? (int)$in['sort_order'] : (int)$before['sort_order'];

      $st = $pdo->prepare("UPDATE rooms SET name=?, sort_order=? WHERE id=?");
      $st->execute([$name, $sort, $id]);

      $after = get_room($id);
      audit('room', $id, 'update', $before, $after);
      out(["room"=>$after]);
    }

    if ($method === 'DELETE' && $id > 0) {
      $before = get_room($id);
      if (!$before) out(["error"=>"not found"], 404);

      $st = $pdo->prepare("UPDATE rooms SET is_deleted=1 WHERE id=?");
      $st->execute([$id]);
      $after = get_room($id);
      audit('room', $id, 'delete', $before, $after);
      out(["ok"=>true]);
    }

    out(["error"=>"method not allowed"], 405);
  }

  /* ----------------------------- RATES ----------------------------- */
  if ($entity === 'rates') {
    if ($method === 'GET') {
      $includeDeleted = ($_GET['include_deleted'] ?? '0') === '1';
      $q = $includeDeleted ? "" : "WHERE is_deleted=0";
      $rows = $pdo->query("SELECT * FROM room_rates $q ORDER BY room_id, start_date")->fetchAll();
      out(["rates"=>$rows]);
    }

    if ($method === 'POST') {
      $in = json_in();
      $roomId = (int)($in['room_id'] ?? 0);
      $start = (string)($in['start_date'] ?? '');
      $end   = (string)($in['end_date'] ?? '');
      $price = (float)($in['price'] ?? 0);

      if ($roomId<=0 || $start==='' || $end==='' || !($end > $start)) out(["error"=>"invalid input"], 400);

      $st = $pdo->prepare("INSERT INTO room_rates(room_id,start_date,end_date,price) VALUES(?,?,?,?)");
      $st->execute([$roomId,$start,$end,$price]);
      $newId = (int)$pdo->lastInsertId();
      $after = get_rate($newId);
      audit('rate', $newId, 'create', null, $after);
      out(["rate"=>$after], 201);
    }

    if ($method === 'DELETE' && $id > 0) {
      $before = get_rate($id);
      if (!$before) out(["error"=>"not found"], 404);

      $st = $pdo->prepare("UPDATE room_rates SET is_deleted=1 WHERE id=?");
      $st->execute([$id]);
      $after = get_rate($id);
      audit('rate', $id, 'delete', $before, $after);
      out(["ok"=>true]);
    }

    out(["error"=>"method not allowed"], 405);
  }

  /* ---------------------------- BOOKINGS ---------------------------- */
  if ($entity === 'bookings') {
    if ($method === 'GET') {
      // можно фильтровать периодом (для оптимизации)
      $from = $_GET['from'] ?? null; // YYYY-MM-DD
      $to   = $_GET['to'] ?? null;   // YYYY-MM-DD
      $includeDeleted = ($_GET['include_deleted'] ?? '0') === '1';

      $where = [];
      $params = [];

      if (!$includeDeleted) $where[] = "b.is_deleted=0";
      if ($from) { $where[] = "b.end_at >= ?"; $params[] = $from . " 00:00:00"; }
      if ($to)   { $where[] = "b.start_at <= ?"; $params[] = $to . " 23:59:59"; }

      $w = $where ? ("WHERE " . implode(" AND ", $where)) : "";

      $st = $pdo->prepare("SELECT b.* FROM bookings b $w ORDER BY b.start_at");
      $st->execute($params);
      $rows = $st->fetchAll();

      // rooms for each booking
      $ids = array_map(fn($x)=>(int)$x['id'], $rows);
      $roomsMap = [];
      if ($ids) {
        $in = implode(",", array_fill(0, count($ids), "?"));
        $st2 = $pdo->prepare("SELECT booking_id, room_id FROM booking_rooms WHERE booking_id IN ($in)");
        $st2->execute($ids);
        foreach ($st2->fetchAll() as $r) {
          $bid = (int)$r['booking_id'];
          $roomsMap[$bid] = $roomsMap[$bid] ?? [];
          $roomsMap[$bid][] = (int)$r['room_id'];
        }
      }

      $outBookings = [];
      foreach ($rows as $b) {
        $bid = (int)$b['id'];
        $outBookings[] = [
          "id"=>$bid,
          "source"=>$b['source'],
          "status"=>$b['status'],
          "startISO"=>date('c', strtotime($b['start_at'])),
          "endISO"=>date('c', strtotime($b['end_at'])),
          "roomIds"=>$roomsMap[$bid] ?? [],
          "client"=>[
            "fullName"=>$b['client_name'],
            "phone"=>$b['client_phone'],
            "documentId"=>$b['client_doc']
          ],
          "notes"=>$b['notes'],
          "discountPct"=>(float)$b['discount_pct'],
          "manualTotal"=>$b['manual_total'] !== null ? (float)$b['manual_total'] : null,
          "prepayment"=>(float)$b['prepayment'],
          "computedTotal"=>(float)$b['computed_total'],
          "finalTotal"=>(float)$b['final_total'],
          "createdAtISO"=>date('c', strtotime($b['created_at'])),
          "updatedAtISO"=>date('c', strtotime($b['updated_at'])),
        ];
      }

      out(["bookings"=>$outBookings]);
    }

    if ($method === 'POST') {
      $in = json_in();

      $roomIds = $in['roomIds'] ?? [];
      if (!is_array($roomIds) || count($roomIds)===0) out(["error"=>"roomIds required"], 400);

      $source = (string)($in['source'] ?? 'site');
      $status = (string)($in['status'] ?? 'confirmed');
      $startISO = (string)($in['startISO'] ?? '');
      $endISO   = (string)($in['endISO'] ?? '');
      $clientName  = trim((string)($in['client']['fullName'] ?? ''));
      $clientPhone = trim((string)($in['client']['phone'] ?? ''));

      if ($startISO==='' || $endISO==='' || $clientName==='' || $clientPhone==='') out(["error"=>"invalid input"], 400);

      $startAt = date('Y-m-d H:i:s', strtotime($startISO));
      $endAt   = date('Y-m-d H:i:s', strtotime($endISO));

      // TODO: тут можно добавить проверку конфликтов на сервере (важно!)
      $discount = (float)($in['discountPct'] ?? 0);
      $manualTotal = array_key_exists('manualTotal',$in) ? $in['manualTotal'] : null;
      $manualTotal = ($manualTotal===null || $manualTotal==='') ? null : (float)$manualTotal;
      $prepay = (float)($in['prepayment'] ?? 0);
      $computed = (float)($in['computedTotal'] ?? 0);
      $final = (float)($in['finalTotal'] ?? 0);
      $notes = $in['notes'] ?? null;
      $doc = $in['client']['documentId'] ?? null;

      $pdo->beginTransaction();

      $st = $pdo->prepare("INSERT INTO bookings(source,status,start_at,end_at,client_name,client_phone,client_doc,notes,discount_pct,manual_total,prepayment,computed_total,final_total)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
      $st->execute([$source,$status,$startAt,$endAt,$clientName,$clientPhone,$doc,$notes,$discount,$manualTotal,$prepay,$computed,$final]);
      $bid = (int)$pdo->lastInsertId();

      $st2 = $pdo->prepare("INSERT INTO booking_rooms(booking_id, room_id) VALUES(?,?)");
      foreach ($roomIds as $rid) {
        $st2->execute([$bid, (int)$rid]);
      }

      $pdo->commit();

      $after = get_booking($bid);
      audit('booking', $bid, 'create', null, $after);
      out(["id"=>$bid], 201);
    }

    if ($method === 'PUT' && $id > 0) {
      $before = get_booking($id);
      if (!$before) out(["error"=>"not found"], 404);

      $in = json_in();
      $roomIds = $in['roomIds'] ?? [];
      if (!is_array($roomIds) || count($roomIds)===0) out(["error"=>"roomIds required"], 400);

      $source = (string)($in['source'] ?? $before['source']);
      $status = (string)($in['status'] ?? $before['status']);

      $startISO = (string)($in['startISO'] ?? '');
      $endISO   = (string)($in['endISO'] ?? '');
      if ($startISO==='' || $endISO==='') out(["error"=>"startISO/endISO required"], 400);

      $startAt = date('Y-m-d H:i:s', strtotime($startISO));
      $endAt   = date('Y-m-d H:i:s', strtotime($endISO));

      $clientName  = trim((string)($in['client']['fullName'] ?? ''));
      $clientPhone = trim((string)($in['client']['phone'] ?? ''));
      if ($clientName==='' || $clientPhone==='') out(["error"=>"client required"], 400);

      $discount = (float)($in['discountPct'] ?? 0);
      $manualTotal = array_key_exists('manualTotal',$in) ? $in['manualTotal'] : null;
      $manualTotal = ($manualTotal===null || $manualTotal==='') ? null : (float)$manualTotal;
      $prepay = (float)($in['prepayment'] ?? 0);
      $computed = (float)($in['computedTotal'] ?? 0);
      $final = (float)($in['finalTotal'] ?? 0);
      $notes = $in['notes'] ?? null;
      $doc = $in['client']['documentId'] ?? null;

      $pdo->beginTransaction();

      $st = $pdo->prepare("UPDATE bookings SET source=?, status=?, start_at=?, end_at=?, client_name=?, client_phone=?, client_doc=?, notes=?, discount_pct=?, manual_total=?, prepayment=?, computed_total=?, final_total=?
                           WHERE id=?");
      $st->execute([$source,$status,$startAt,$endAt,$clientName,$clientPhone,$doc,$notes,$discount,$manualTotal,$prepay,$computed,$final,$id]);

      $pdo->prepare("DELETE FROM booking_rooms WHERE booking_id=?")->execute([$id]);
      $st2 = $pdo->prepare("INSERT INTO booking_rooms(booking_id, room_id) VALUES(?,?)");
      foreach ($roomIds as $rid) {
        $st2->execute([$id, (int)$rid]);
      }

      $pdo->commit();

      $after = get_booking($id);
      audit('booking', $id, 'update', $before, $after);
      out(["ok"=>true]);
    }

    if ($method === 'DELETE' && $id > 0) {
      $before = get_booking($id);
      if (!$before) out(["error"=>"not found"], 404);

      $st = $pdo->prepare("UPDATE bookings SET is_deleted=1, deleted_at=NOW() WHERE id=?");
      $st->execute([$id]);

      $after = get_booking($id);
      audit('booking', $id, 'delete', $before, $after);
      out(["ok"=>true]);
    }

    out(["error"=>"method not allowed"], 405);
  }

  /* ---------------------------- AUDIT ---------------------------- */
  if ($entity === 'audit') {
    if ($method === 'GET') {
      $type = $_GET['type'] ?? '';
      $eid  = (int)($_GET['id'] ?? 0);
      if ($type==='' || $eid<=0) out(["error"=>"type and id required"], 400);

      $st = $pdo->prepare("SELECT * FROM audit_log WHERE entity_type=? AND entity_id=? ORDER BY id DESC LIMIT 200");
      $st->execute([$type,$eid]);
      out(["audit"=>$st->fetchAll()]);
    }
    out(["error"=>"method not allowed"], 405);
  }

  out(["error"=>"unknown endpoint"], 404);

} catch (Throwable $e) {
  out(["error"=>"server_error", "details"=>$e->getMessage()], 500);
}
