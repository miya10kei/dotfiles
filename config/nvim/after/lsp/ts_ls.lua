-- typescript-language-server は同居する `typescript` を必要とするが、
-- mise では別 prefix にインストールされるため tsserver の所在を明示する
-- この設定はどの filetype のファイルを開いても評価されるため、mise はサーバーの起動時にだけ呼ぶ
---@type vim.lsp.Config
return {
  before_init = function(params)
    local mise_root = vim.fn.executable("mise") == 1 and vim.trim(vim.fn.system({ "mise", "where", "npm:typescript" }))
      or ""
    if vim.v.shell_error ~= 0 or mise_root == "" then
      vim.notify("mise where npm:typescript failed; ts_ls may not find tsserver", vim.log.levels.WARN)
      return
    end
    params.initializationOptions = vim.tbl_deep_extend("force", params.initializationOptions or {}, {
      tsserver = { path = mise_root .. "/lib/node_modules/typescript/lib" },
    })
  end,
}
