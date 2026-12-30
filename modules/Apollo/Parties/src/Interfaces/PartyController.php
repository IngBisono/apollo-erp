<?php

declare(strict_types=1);

namespace Apollo\Parties\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Parties\Application\Parties;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Application\PartyNotFound;
use Apollo\Parties\Application\SharedPartnerChangeDenied;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyConflict;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;
use stdClass;

final readonly class PartyController
{
    public const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

    private const UUID_RULE = 'regex:/^'.self::UUID.'$/D';

    private const TEXT = 'regex:/^[^\x00-\x1f\x7f]+$/uD';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    public function __construct(private Parties $parties) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $kind = $this->kind($request);
            $rules = ['page' => $this->pageRules(), 'active' => ['sometimes', 'required', 'string', 'in:true,false'],
                'q'          => ['sometimes', 'required', 'string', 'max:160', self::TEXT, self::NONBLANK]];
            $rules += match ($kind) {
                PartyKind::Agency   => ['reference_policy' => ['sometimes', 'required', Rule::in(PartyProfile::POLICIES)]],
                PartyKind::Supplier => ['service' => ['sometimes', 'required', Rule::in(PartyProfile::SERVICES)]],
                PartyKind::Contact  => [],
            };
            $query = $this->query($request, $rules);

            return $this->parties->list($kind, $request->route('agency'), $query, (int) ($query['page'] ?? 1));
        });
    }

    public function show(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->parties->find($this->kind($request), $request->route('agency'), $request->route('id'))];
        });
    }

    public function history(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $query = $this->query($request, ['page' => $this->pageRules()]);

            return $this->parties->history($this->kind($request), $request->route('agency'), $request->route('id'), (int) ($query['page'] ?? 1));
        });
    }

    public function change(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $kind = $this->kind($request);
            $id = $request->route('id');
            $input = $this->body($request, $kind, $id === null);
            $canonical = $input['partner'] ?? null;
            $details = $canonical === null ? null : new PartnerDetails($canonical['name'], $canonical['tax_id'] ?? null,
                $canonical['email'] ?? null, $canonical['phone'] ?? null);
            $services = $input['services'] ?? [];
            sort($services, SORT_STRING);

            return ['data' => $this->parties->apply(new PartyCommand($kind, $request->route('agency'), $id ?? $input['operation_id'],
                $input['operation_id'], $input['expected_revision'], $input['active'], $input['reference_policy'] ?? null,
                $services, $input['partner_id'] ?? null, $details, $input['expected_partner_version'] ?? null))];
        });
    }

    private function body(Request $request, PartyKind $kind, bool $creating): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > 4096) {
            throw ValidationException::withMessages(['form' => 'Se requiere un comando JSON.']);
        }
        $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        if (! $body instanceof stdClass || (property_exists($body, 'partner') && ! $body->partner instanceof stdClass) ||
            (property_exists($body, 'services') && ! is_array($body->services))) {
            throw ValidationException::withMessages(['form' => 'Formato de comando no válido.']);
        }
        $input = (array) $body;
        if (isset($input['partner'])) {
            $input['partner'] = (array) $input['partner'];
        }
        // Unexpected stdClass values cause Laravel Validator rules to fail with TypeError instead of 422.
        $hasObject = false;
        array_walk_recursive($input, static function (mixed $value) use (&$hasObject): void {
            $hasObject = $hasObject || is_object($value);
        });
        if ($hasObject) {
            throw ValidationException::withMessages(['form' => 'Formato de comando no válido.']);
        }
        if ($creating ? isset($input['partner']) === isset($input['partner_id'])
            : isset($input['partner']) !== isset($input['expected_partner_version'])) {
            throw ValidationException::withMessages(['partner' => 'Se requiere una fuente canónica y su versión al editar.']);
        }
        $fields = $kind === PartyKind::Contact ? 'name,email,phone' : 'name,tax_id,email,phone';
        $rules = [
            'operation_id'      => ['required', 'string', self::UUID_RULE],
            'expected_revision' => ['required', 'integer:strict', $creating ? 'in:0' : 'between:1,2147483646'],
            'active'            => ['required', 'boolean:strict'],
            'partner'           => ['sometimes', 'required', 'array:'.$fields, 'required_array_keys:'.($creating ? 'name' : $fields)],
            'partner.name'      => ['required_with:partner', 'string', 'max:160', self::TEXT, self::NONBLANK],
            'partner.email'     => ['nullable', 'string', 'email:rfc', 'max:254'],
            'partner.phone'     => ['nullable', 'string', 'regex:/^[0-9+(). xX#-]{1,40}$/D'],
        ];
        if ($kind !== PartyKind::Contact) {
            $rules['partner.tax_id'] = ['nullable', 'string', 'regex:/^[A-Za-z0-9][A-Za-z0-9 .-]{0,39}$/D'];
        }
        $rules += $creating
            ? ['partner_id' => ['sometimes', 'required', 'integer:strict', 'between:1,9007199254740991']]
            : ['expected_partner_version' => ['sometimes', 'required', 'string', 'regex:/^[a-f0-9]{64}$/D']];
        $rules += match ($kind) {
            PartyKind::Agency   => ['reference_policy' => ['required', 'string', Rule::in(PartyProfile::POLICIES)]],
            PartyKind::Contact  => [],
            PartyKind::Supplier => ['services' => ['required', 'array', 'list', 'min:1', 'max:2'],
                'services.*'                   => ['required', 'string', 'distinct:strict', Rule::in(PartyProfile::SERVICES)]],
        };

        return $this->validate($input, $rules);
    }

    private function kind(Request $request): PartyKind
    {
        return PartyKind::from($request->route('party_kind'));
    }

    private function query(Request $request, array $rules): array
    {
        if ($request->getContent() !== '') {
            throw ValidationException::withMessages(['query' => 'No se admite un cuerpo.']);
        }

        return $this->validate($request->query(), $rules);
    }

    private function validate(array $input, array $rules): array
    {
        $fields = array_filter(array_keys($rules), fn (string $key): bool => ! str_contains($key, '.'));
        if (array_diff(array_keys($input), $fields) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }

        return Validator::make($input, $rules)->validate();
    }

    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Parties::MAX_PAGE];
    }

    private function respond(callable $operation): JsonResponse
    {
        try {
            return response()->json($operation());
        } catch (SharedPartnerChangeDenied) {
            return response()->json(['error' => ['code' => 'shared_partner_change_denied']], 403);
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (PartyNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (PartyConflict $error) {
            return response()->json(['error' => $error->existingPartnerId === null ? ['code' => 'conflict']
                : ['code' => 'party_duplicate', 'existing_partner_id' => $error->existingPartnerId]], 409);
        } catch (InvalidArgumentException|JsonException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
