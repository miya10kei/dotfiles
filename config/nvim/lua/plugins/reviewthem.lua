---@type LazySpec
return {
  {
    "KEY60228/reviewthem.nvim",
    config = function()
      require("reviewthem").setup()
    end,
  },
}
