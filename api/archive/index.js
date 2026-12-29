const { createHandler } = require("../lib/archive");
const { AzureStore } = require("../lib/store");

let handler;
module.exports = async function (context, req) {
  handler ||= createHandler(new AzureStore());
  context.res = await handler(req);
};
