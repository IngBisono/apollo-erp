<?php

declare(strict_types=1);

namespace Apollo\Catalog\Interfaces;

use Apollo\Catalog\Application\Catalog;
use Apollo\Catalog\Application\CatalogCommand;
use Apollo\Catalog\Application\CatalogNotFound;
use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\PlaceType;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;
use stdClass;

final readonly class CatalogController
{
    public const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    private const TEXT = 'regex:/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/uD';

    public function __construct(private Catalog $catalog) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $resource = $this->resource($request);
            $rules = ['active' => ['sometimes', 'string', 'in:true,false'],
                'q'            => ['sometimes', 'required', 'string', 'max:160', self::NONBLANK, self::TEXT]];
            if ($resource === CatalogResource::Place) {
                $rules += ['type' => ['sometimes', Rule::enum(PlaceType::class)],
                    'zone_id'     => ['sometimes', 'string', $this->uuidRule()]];
            }
            $params = $this->query($request, $rules + ['page' => $this->pageRules()]);
            $page = (int) ($params['page'] ?? 1);

            return $this->catalog->list($resource, $params, $page);
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->catalog->find($this->resource($request), $id)];
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->catalog->history($this->resource($request), $id, (int) ($params['page'] ?? 1));
        });
    }

    public function create(Request $request): JsonResponse
    {
        return $this->change($request, null);
    }

    public function revise(Request $request, string $id): JsonResponse
    {
        return $this->change($request, $id);
    }

    private function change(Request $request, ?string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $resource = $this->resource($request);
            $rules = [
                'operation_id'      => ['required', 'string', $this->uuidRule()],
                'expected_revision' => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
                'name'              => ['required', 'string', 'max:160', self::NONBLANK, self::TEXT],
                'active'            => ['required', 'boolean:strict'],
            ];
            if ($resource === CatalogResource::Zone) {
                $rules['code'] = ['required', 'string', 'regex:/^[A-Z0-9][A-Z0-9_-]{0,31}$/D'];
            } else {
                $rules += [
                    'type'                      => ['required', Rule::enum(PlaceType::class)],
                    'iata_code'                 => ['nullable', 'string', 'regex:/^[A-Z]{3}$/D'],
                    'aliases'                   => ['sometimes', 'array', 'list', 'max:5'],
                    'aliases.*'                 => ['required', 'string', 'max:80', self::NONBLANK, self::TEXT],
                    'access_instructions'       => ['nullable', 'string', 'max:500', self::TEXT],
                    'zone_assignment'           => ['sometimes', 'array:zone_id,starts_on,ends_on', 'required_array_keys:zone_id,starts_on'],
                    'zone_assignment.zone_id'   => ['required_with:zone_assignment', 'string', $this->uuidRule()],
                    'zone_assignment.starts_on' => ['required_with:zone_assignment', 'date_format:Y-m-d'],
                    'zone_assignment.ends_on'   => ['nullable', 'date_format:Y-m-d'],
                ];
            }
            $input = $this->commandBody($request, $rules);
            $operation = $input['operation_id'];
            $revision = $input['expected_revision'];
            $assignment = isset($input['zone_assignment']) ? ZoneAssignment::fromArray($input['zone_assignment'] + ['ends_on' => null]) : null;
            unset($input['operation_id'], $input['expected_revision'], $input['zone_assignment']);
            if ($resource === CatalogResource::Place) {
                $input += ['iata_code' => null, 'aliases' => [], 'access_instructions' => null];
            }

            return ['data' => $this->catalog->apply(new CatalogCommand($resource, $id ?? $operation, $operation, $revision, $input, $assignment))];
        });
    }

    private function resource(Request $request): CatalogResource
    {
        return CatalogResource::from($request->route('catalog_resource'));
    }

    private function query(Request $request, array $rules): array
    {
        $query = $request->query();
        $this->requireKnownFields($query, $rules);
        if ($request->getContent() !== '') {
            throw ValidationException::withMessages(['query' => 'No se admite un cuerpo.']);
        }

        return Validator::make($query, $rules)->validate();
    }

    private function commandBody(Request $request, array $rules): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > 16384) {
            throw ValidationException::withMessages(['form' => 'Se requiere un comando JSON.']);
        }
        $body = json_decode($request->getContent(), false, 32, JSON_THROW_ON_ERROR);
        if (! $body instanceof stdClass || (property_exists($body, 'aliases') && ! is_array($body->aliases)) ||
            (property_exists($body, 'zone_assignment') && ! $body->zone_assignment instanceof stdClass)) {
            throw ValidationException::withMessages(['form' => 'Formato de comando no válido.']);
        }
        $input = (array) $body;
        if (isset($input['zone_assignment'])) {
            $input['zone_assignment'] = (array) $input['zone_assignment'];
        }
        // Unexpected stdClass values cause Laravel Validator rules to fail with TypeError instead of 422.
        $hasObject = false;
        array_walk_recursive($input, static function (mixed $value) use (&$hasObject): void {
            $hasObject = $hasObject || is_object($value);
        });
        if ($hasObject) {
            throw ValidationException::withMessages(['form' => 'Formato de comando no válido.']);
        }
        $this->requireKnownFields($input, $rules);

        return Validator::make($input, $rules)->validate();
    }

    private function requireKnownFields(array $input, array $rules): void
    {
        $known = array_filter(array_keys($rules), fn (string $field): bool => ! str_contains($field, '.'));
        if (array_diff(array_keys($input), $known) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
    }

    private function uuidRule(): string
    {
        return 'regex:/^'.self::UUID.'$/D';
    }

    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Catalog::MAX_PAGE];
    }

    private function respond(callable $operation): JsonResponse
    {
        try {
            return response()->json($operation());
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (CatalogNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (CatalogConflict $conflict) {
            $error = $conflict->existingId === null
                ? ['code' => 'conflict']
                : ['code' => 'catalog_duplicate', 'existing_id' => $conflict->existingId];

            return response()->json(['error' => $error], 409);
        } catch (InvalidArgumentException|JsonException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
