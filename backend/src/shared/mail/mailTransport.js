import nodemailer from "nodemailer";
export function createMailTransport(config) {
  const { from: _from, ...smtp } = config;
  return nodemailer.createTransport({
    ...smtp,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
