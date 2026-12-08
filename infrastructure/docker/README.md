# Docker assets

`entrypoint.sh` fixes ownership of the object-store volume and then executes the process as the image `node` user. Service Dockerfiles live next to `apps/api` and `apps/worker`.