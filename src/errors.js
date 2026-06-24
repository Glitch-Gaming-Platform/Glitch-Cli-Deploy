export class CliError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'CliError';
    this.code = options.code || 'CLI_ERROR';
    this.exitCode = options.exitCode || 1;
    this.details = options.details;
  }
}

export class ApiError extends CliError {
  constructor(message, options = {}) {
    super(message, {
      code: options.code || 'API_ERROR',
      exitCode: options.exitCode || 1,
      details: options.details,
    });
    this.status = options.status;
    this.data = options.data;
  }
}
