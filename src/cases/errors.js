export class ValidationError extends TypeError {
    constructor(message, options) {
        super(message, options);
        this.name = "ValidationError";
    }
}

export class CaseNotFoundError extends Error {
    constructor(caseNumber) {
        super(`Case ${String(caseNumber)} was not found`);
        this.name = "CaseNotFoundError";
        this.caseNumber = caseNumber;
    }
}

export class InvalidStatusError extends ValidationError {
    constructor(status) {
        super(`Invalid case status: ${String(status)}`);
        this.name = "InvalidStatusError";
    }
}

export class StorageError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "StorageError";
    }
}

/** A save was based on a revision that is no longer current. Reload before retrying. */
export class StorageConflictError extends StorageError {
    constructor(message = "Store changed since load; reload and reapply your changes") {
        super(message);
        this.name = "StorageConflictError";
    }
}
