import { vi } from 'vitest'
import { PokemonRepository } from '../../../../domain/ports/PokemonRepository'
import { PokemonReference } from '../../../../../../shared/domain/value-objects'
import { PokemonItem } from '../../../../domain/value-objects/PokemonItem'

export const createDelayedPromise = <T>(data: T, delay = 100) => {
	return new Promise<T>((resolve) => {
		setTimeout(() => resolve(data), delay)
	})
}

export const createPokemonListFixtures = () => {
	const references = [new PokemonReference('bulbasaur'), new PokemonReference('ivysaur'), new PokemonReference('venusaur')]

	const items = [
		new PokemonItem('bulbasaur', 20, 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png'),
		new PokemonItem('ivysaur', 10, 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/2.png'),
		new PokemonItem('venusaur', 7, 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/3.png')
	]

	const repository: PokemonRepository = {
		findAllByType: vi.fn().mockResolvedValue(references),
		findDetailsByName: vi.fn().mockImplementation((name: string) => Promise.resolve(items.find((item) => item.name === name)))
	}

	return { references, items, repository }
}
