import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny } from "zod";

export interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      if (schemas.query) {
        const parsedQuery = schemas.query.parse(req.query) as Request["query"];
        Object.defineProperty(req, "query", {
          value: parsedQuery,
          configurable: true,
          enumerable: true,
          writable: true,
        });
      }
      if (schemas.params) {
        const parsedParams = schemas.params.parse(req.params) as Request["params"];
        Object.defineProperty(req, "params", {
          value: parsedParams,
          configurable: true,
          enumerable: true,
          writable: true,
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
