-- Plugin APISIX API HUB: galat 5xx yang dibuat gateway sendiri (Data Service tidak terjangkau,
-- timeout, galat internal) dijadikan Problem Details RFC 9457 dengan `code` dan `request_id`,
-- sama seperti penolakan 401/403/429 dari exit-transformer (SDD §5.4, ADR-001). Respons yang
-- benar-benar dikirim upstream tidak pernah diubah. Konfigurasi `problems` dibangkitkan
-- scripts/gen-apisix.mjs dari katalog galat paket contracts.
local core = require("apisix.core")
local ngx = ngx

local problem_schema = {
    type = "object",
    properties = {
        code = { type = "string", minLength = 1 },
        slug = { type = "string", minLength = 1 },
        title = { type = "string", minLength = 1 },
        detail = { type = "string", minLength = 1 },
        retry_after = { type = "integer", minimum = 1 },
    },
    required = { "code", "slug", "title", "detail" },
}

local schema = {
    type = "object",
    properties = {
        type_base = { type = "string", minLength = 1 },
        problems = {
            type = "object",
            patternProperties = { ["^5[0-9][0-9]$"] = problem_schema },
            additionalProperties = false,
        },
    },
    required = { "type_base", "problems" },
}

local _M = {
    version = 0.1,
    priority = 449,
    name = "apihub-problem",
    schema = schema,
}

function _M.check_schema(conf)
    return core.schema.check(schema, conf)
end

function _M.header_filter(conf, ctx)
    if core.response.get_response_source(ctx) == "upstream" then
        return
    end
    local status = ngx.status
    local problem = conf.problems[tostring(status)]
    if not problem then
        return
    end
    local base = string.gsub(conf.type_base, "/+$", "")
    local body = core.json.encode({
        type = base .. "/" .. problem.slug,
        title = problem.title,
        status = status,
        detail = problem.detail,
        code = problem.code,
        request_id = core.request.header(ctx, "X-Request-ID"),
    })
    ctx.apihub_problem_body = body
    core.response.set_header("Content-Type", "application/problem+json",
        "Content-Length", #body, "Cache-Control", "no-store")
    if problem.retry_after then
        core.response.set_header("Retry-After", problem.retry_after)
    end
end

function _M.body_filter(conf, ctx)
    local body = ctx.apihub_problem_body
    if not body then
        return
    end
    -- Badan asli (halaman HTML nginx) dibuang; badan Problem Details dikirim sekali.
    if ctx.apihub_problem_sent then
        ngx.arg[1] = ""
        return
    end
    ctx.apihub_problem_sent = true
    ngx.arg[1] = body
    ngx.arg[2] = true
end

return _M
