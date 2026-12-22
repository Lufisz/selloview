// The `code` is stable and safe to show or log; the message is for the operator.
export class CodedError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}
