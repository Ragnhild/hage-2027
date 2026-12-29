const { WeatherStore } = require("../lib/weather-store");
const { createWeatherHandler } = require("../lib/weather-handler");
let handler;
module.exports = async (context, req) => {
  try {
    handler ||= createWeatherHandler(new WeatherStore());
    context.res = await handler(req);
  } catch {
    context.res = { status: 503, headers: { "Cache-Control": "no-store" },
      body: { error: "Værloggen er ikke tilgjengelig ennå." } };
  }
};
