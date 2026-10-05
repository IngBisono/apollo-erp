<?php

declare(strict_types=1);

namespace Apollo\Lab\Interfaces;

use Apollo\Lab\Application\Zones;
use Apollo\Lab\Domain\Zone;
use Apollo\Lab\Domain\ZoneConflict;
use Apollo\Lab\Domain\ZoneNotFound;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class ZoneHttp
{
    public function __construct(private Zones $zones, private string $allowedOrigin) {}

    public function handle(Request $request): JsonResponse
    {
        try {
            $host = (string) $request->headers->get('host');
            if (! in_array($request->server->get('REMOTE_ADDR'), ['127.0.0.1', '::ffff:127.0.0.1'], true)
                || ! preg_match('/^127\.0\.0\.1:\d+$/D', $host)
                || $request->headers->get('X-Apollo-Lab') !== '1'
                || ($request->headers->has('Origin') && $request->headers->get('Origin') !== $this->allowedOrigin)) {
                return $this->error(403, 'Origen no permitido.');
            }
            $path = $request->getPathInfo();
            if (! preg_match('#^/api/lab/v1/zones(?:/([a-zA-Z0-9-]{1,64}))?$#D', $path, $matches)) {
                return $this->error(404, 'Recurso no encontrado.');
            }
            $id = $matches[1] ?? null;
            if ($request->isMethod('GET') && $id === null) {
                $page = $request->query->all()['page'] ?? '1';
                if (! is_string($page) || ! preg_match('/^[1-9][0-9]{0,2}$/D', $page)) {
                    return $this->error(422, 'Página inválida.');
                }
                $result = $this->zones->list((int) $page);
                $result['data'] = array_map(fn (Zone $zone) => $zone->toArray(), $result['data']);

                return $this->response($result);
            }
            if (! ($request->isMethod('POST') && $id === null) && ! ($request->isMethod('PUT') && $id !== null)) {
                return $this->error(405, 'Método no permitido.');
            }
            if ($request->headers->get('Content-Type') !== 'application/json') {
                return $this->error(415, 'Se requiere application/json.');
            }
            if (strlen($request->getContent()) > 4096) {
                return $this->error(413, 'Solicitud demasiado grande.');
            }
            $input = json_decode($request->getContent(), flags: JSON_THROW_ON_ERROR);
            if (! $input instanceof \stdClass) {
                return $this->error(422, 'Se requiere un objeto de zona.');
            }
            $input = (array) $input;
            $keys = $id === null ? ['code', 'name'] : ['code', 'name', 'version'];
            if (array_diff(array_keys($input), $keys) || array_diff($keys, array_keys($input))
                || ! is_string($input['code']) || ! is_string($input['name'])
                || ($id !== null && ! is_int($input['version']))) {
                return $this->error(422, 'Campos de zona inválidos.');
            }
            $saved = $id === null
                ? $this->zones->create($input['code'], $input['name'])
                : $this->zones->update($id, $input['version'], $input['code'], $input['name']);

            return $this->response($saved->toArray(), $id === null ? 201 : 200);
        } catch (\JsonException) {
            return $this->error(400, 'JSON inválido.');
        } catch (\InvalidArgumentException $exception) {
            return $this->error(422, $exception->getMessage());
        } catch (ZoneNotFound $exception) {
            return $this->error(404, $exception->getMessage());
        } catch (ZoneConflict $exception) {
            return $this->error(409, $exception->getMessage());
        } catch (\Throwable $exception) {
            // SQL messages can contain credentials or input; only retain the exception type.
            error_log('Apollo lab request failed: '.$exception::class);

            return $this->error(500, 'No se pudo procesar la solicitud.');
        }
    }

    private function error(int $status, string $message): JsonResponse
    {
        return $this->response(['error' => ['message' => $message]], $status);
    }

    private function response(array $body, int $status = 200): JsonResponse
    {
        return new JsonResponse($body, $status, ['Cache-Control' => 'no-store', 'X-Content-Type-Options' => 'nosniff']);
    }
}
