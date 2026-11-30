import { DatabaseIdError } from "../../utils/databaseId.js";

export function createFilmsController(service) {
  function handle(read, failure) {
    return async (req, res) => {
      try {
        const data = await read(req);
        if (data === undefined)
          return res
            .status(404)
            .json({ success: false, error: "Film not found" });
        res.status(200).json({ success: true, data });
      } catch (error) {
        if (error instanceof DatabaseIdError)
          return res.status(400).json({ success: false, error: error.message });
        console.error("Film read failed");
        res.status(500).json({ success: false, error: failure });
      }
    };
  }

  function write(action, okStatus, failure){
    return async (req, res)=>{
      try{
        const actor = req.user ?? req.actor ?? null;
        const data = await action(req, actor);
        res.status(okStatus).json({ success: true, data });
      }catch(error){
        if (error instanceof DatabaseIdError){
          return res.status(400).json({success:false, error:error.message});
        }
        if(error.status){
          return res.status(error.status).json({success:false, error: error.message,
            ...(error.code ? {code: error.code} :{}),

          })
        }
        console.error("Film write failed");
        res.status(500).json({success: false, error: failure});
      }
    }
  }

  return {
    listFilms: handle(
      () => service.listFilms(),
      "There was a inside error while fetching films",
    ),
    getFilm: handle(
      (req) => service.getFilm(req.params.id),
      " There was an inside error while fetching film",
    ),
    createFilm: write(
      (req, actor) => service.createFilm(req.body, actor),
      201,
      "There was an inside error while creating film",
    ),
    updateFilm: write(
      (req, actor) => service.updateFilm(req.params.id, req.body, actor),
      200,
      "There was an inside error while updating film"
    )
  };
}
