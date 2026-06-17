const Controller = require('./Controller');

class ReportQueueController {
  constructor(Service) {
    this.service = Service;
  }

  async list_jobs(request, response) {
    await Controller.handleRequest(request, response, this.service.list_jobs);
  }

  async kill_job(request, response) {
    await Controller.handleRequest(request, response, this.service.kill_job);
  }
}

module.exports = ReportQueueController;
