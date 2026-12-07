/**
 * Skrip Lua untuk penulis kebijakan (Management API dan Worker). Dijalankan atomik oleh Redis.
 */

/**
 * Penulisan bersyarat snapshot (ADR-003): snapshot dengan `generation` lebih kecil atau sama dengan
 * yang tersimpan ditolak, sehingga jalur cepat dan jalur terjamin tidak saling memundurkan.
 * Bila tertulis, pesan invalidasi diterbitkan dalam skrip yang sama.
 *
 * KEYS[1] kunci snapshot; ARGV[1] generation; ARGV[2] JSON snapshot; ARGV[3] kanal invalidasi;
 * ARGV[4] client_id. Mengembalikan 1 bila tertulis, 0 bila diabaikan.
 */
export const WRITE_POLICY_LUA = `
local current = redis.call('GET', KEYS[1])
if current then
  local ok, decoded = pcall(cjson.decode, current)
  if ok and type(decoded) == 'table' then
    local stored = tonumber(decoded['generation'])
    if stored ~= nil and stored >= tonumber(ARGV[1]) then
      return 0
    end
  end
end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('PUBLISH', ARGV[3], ARGV[4])
return 1
`;

/**
 * Heartbeat (ADR-003, SDD §9.5): hanya menyegarkan `policy:meta` yang sudah ada. Meta yang hilang
 * hanya ditulis ulang setelah sinkron penuh, agar client sah tidak terkena 403.
 *
 * KEYS[1] kunci meta; ARGV[1] refreshed_at (ISO 8601); ARGV[2] penulis.
 */
export const HEARTBEAT_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  redis.call('HSET', KEYS[1], 'refreshed_at', ARGV[1], 'writer', ARGV[2])
  return 1
end
return 0
`;
