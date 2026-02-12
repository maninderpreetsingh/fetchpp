export class FetchPPError extends Error {
  name = "FetchPPError";
  cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.cause = cause;
  }
}

export class TimeoutError extends FetchPPError {
  name = "TimeoutError";
}

export type HTTPErrorData = {
  requestId?: string;
  url?: string;
  method?: string;
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  bodyText?: string;     // truncated preview
  bodyJson?: unknown;    // parsed json if available
};

export class HTTPError extends FetchPPError {
  name = "HTTPError";
  response: Response;
  data: HTTPErrorData;

  constructor(response: Response, message?: string, data?: Partial<HTTPErrorData>) {
    super(message ?? `HTTP ${response.status}`);
    this.response = response;
    this.data = {
      status: response.status,
      statusText: response.statusText,
      ...data,
    };
  }
}

export class CircuitOpenError extends FetchPPError {
  name = "CircuitOpenError";
}