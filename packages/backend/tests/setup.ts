// Tests exercise failure paths on purpose; the log stays quiet unless asked for.
process.env.RENDERING_LOG ??= "error";
