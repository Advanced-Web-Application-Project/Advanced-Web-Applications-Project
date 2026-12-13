import { sendStaffError } from "../staff/staffAuthError.js";
export function createStaffScreeningsController(service, scheduling) {
  return {
    async programme(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        res.json({
          success: true,
          data: await service.programme(req.query, req.staffActor),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async editDetails(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        res.json({
          success: true,
          data: await scheduling.editDetails(
            req.params.screeningId,
            req.staffActor,
          ),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async update(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        res.json({
          success: true,
          data: await scheduling.update(
            req.params.screeningId,
            req.body,
            req.staffActor,
          ),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async timeOptions(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        res.json({
          success: true,
          data: await scheduling.timeOptions(req.query, req.staffActor),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async create(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        res.status(201).json({
          success: true,
          data: await scheduling.create(req.body, req.staffActor),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async detail(req, res) {
      try {
        res.json({
          success: true,
          data: await service.detail(req.params.screeningId, req.staffActor),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
    async list(req, res) {
      try {
        res.json({
          success: true,
          data: await service.list(req.query, req.staffActor),
        });
      } catch (error) {
        sendStaffError(res, error);
      }
    },
  };
}
