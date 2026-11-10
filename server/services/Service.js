class Service {
  static rejectResponse(message, error, code = 500) {
    const details = [error.message || error.toString()];
    if (error.stack) {
      const stack_entries = Array.isArray(error.stack)
        ? error.stack
        : String(error.stack).split('\n');
      stack_entries.forEach(entry => {
        details.push(entry);
      });
    }

    const payload = {
      message: message,
      details: details
    };
    return { payload, code };
  }

  static successResponse(payload, code = 200) {
    return { payload, code };
  }
}

module.exports = Service;
